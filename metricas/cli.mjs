/**
 * CLI de métricas: lee las hojas LEADS + Meta, resuelve Contactados (reglas,
 * caché `_CONTACTADOS` e IA opcional), arma la tabla canónica y la publica.
 *
 * Uso:
 *   node metricas/cli.mjs --clinica kp --dry-run --out /tmp/metricas-kp.json
 *   node metricas/cli.mjs --todas
 *   node metricas/cli.mjs --clinica kp
 *   node metricas/cli.mjs --todas --tab-prueba
 *   node metricas/cli.mjs --todas --tab-prueba --formato   (sólo reaplica el formato canónico)
 *
 * `--tab-prueba` usa la pestaña `MÉTRICAS PRUEBA` (en vez de la pestaña
 * normal de la clínica) para leer snapshots, cuadres y publicar; la caché
 * `_CONTACTADOS` sigue en la misma hoja. Si la pestaña no existe, el publicador
 * la crea antes de escribir; si ya existe, no toca su estructura.
 *
 * `--dry-run` no escribe ni en la hoja ni en `_CONTACTADOS`; sólo imprime/guarda
 * el JSON. Los datos de red se pueden inyectar en las pruebas sin tocar Sheets.
 * Las clínicas `soloLectura` (GOI, S6) se saltean en `--todas` y fallan si se
 * piden explícitamente sin `--dry-run`.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CARPETA_ACTIVAS_DRIVE_ID,
  CLINICAS,
  TOKEN_CARPETA_ACTIVA,
  obtenerClinica,
} from "./clinicas.mjs";
import { agregarMetricas } from "./agregar.mjs";
import { atribuirLeads } from "./atribucion.mjs";
import { claveLead, obtenerTokenGoogle, leerLeadsDeSheets } from "./leads.mjs";
import { leerMetaClinica, filtrarMetaDesde } from "./meta.mjs";
import { clasificarIAFetch, resolverContactados } from "./contactados.mjs";
import {
  TAB_METRICAS_PRUEBA,
  formatearTab,
  guardarCacheContactados,
  leerCacheContactados,
  publicarMetricas,
} from "./publicar.mjs";

const METRICAS_DIR = dirname(fileURLToPath(import.meta.url));

export function parsearArgs(argv = []) {
  const opciones = {
    clinica: null,
    todas: false,
    dryRun: false,
    tabPrueba: false,
    formato: false,
    out: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      opciones.dryRun = true;
    } else if (arg === "--tab-prueba") {
      opciones.tabPrueba = true;
    } else if (arg === "--formato") {
      opciones.formato = true;
    } else if (arg === "--todas") {
      opciones.todas = true;
    } else if (arg === "--clinica") {
      const valor = argv[i + 1];
      if (!valor || valor.startsWith("--")) throw new Error("falta el valor de --clinica");
      opciones.clinica = valor;
      i += 1;
    } else if (arg.startsWith("--clinica=")) {
      opciones.clinica = arg.slice("--clinica=".length);
    } else if (arg === "--out") {
      const valor = argv[i + 1];
      if (!valor || valor.startsWith("--")) throw new Error("falta el valor de --out");
      opciones.out = valor;
      i += 1;
    } else if (arg.startsWith("--out=")) {
      opciones.out = arg.slice("--out=".length);
    } else {
      throw new Error(`opción desconocida: ${arg}`);
    }
  }
  return opciones;
}

function crearLectorLeadsDefecto(env = process.env) {
  let token = null;
  return async (clinica) => {
    if (!token) token = await obtenerTokenGoogle({ env });
    return leerLeadsDeSheets(clinica, { accessToken: token });
  };
}

function crearLectorMetaDefecto() {
  return async (clinica) => leerMetaClinica(clinica);
}

function normalizarCarpeta(valor) {
  return String(valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/** true si la clínica tiene su carpeta dentro de la carpeta de clínicas activas. */
export function clinicaEstaActiva(clinica, nombresCarpetas = []) {
  const token = normalizarCarpeta(
    clinica?.carpetaActiva ?? TOKEN_CARPETA_ACTIVA[clinica?.key] ?? clinica?.nombre,
  ).trim();
  if (!token) return true;
  return nombresCarpetas.some((nombre) => normalizarCarpeta(nombre).includes(token));
}

/** Lista los nombres de las carpetas dentro de la carpeta de clínicas activas. */
async function listarCarpetasActivasPorDefecto(env = process.env) {
  const token = await obtenerTokenGoogle({ env });
  const q = `'${CARPETA_ACTIVAS_DRIVE_ID}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
  const url =
    "https://www.googleapis.com/drive/v3/files?" +
    new URLSearchParams({
      q,
      fields: "files(id,name)",
      pageSize: "1000",
      supportsAllDrives: "true",
      includeItemsFromAllDrives: "true",
    });
  const respuesta = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!respuesta.ok) {
    throw new Error(`HTTP ${respuesta.status} al leer la carpeta de clínicas activas`);
  }
  const datos = await respuesta.json();
  return (datos.files ?? []).map((archivo) => archivo.name);
}

function urlChatCompletions(base) {
  const limpia = String(base ?? "").trim().replace(/\/+$/g, "");
  if (limpia.endsWith("/chat/completions")) return limpia;
  return `${limpia}/chat/completions`;
}

function crearClasificadorIA(deps = {}) {
  if (typeof deps.clasificarIA === "function") return deps.clasificarIA;
  const apiKey = process.env.LLM_API_KEY;
  const base = process.env.LLM_BASE_URL;
  const modelo = process.env.LLM_MODEL;
  if (!apiKey || !base || !modelo) return null;
  return clasificarIAFetch({
    url: urlChatCompletions(base),
    apiKey,
    modelo,
    fetch: deps.fetch ?? globalThis.fetch,
    dormir: deps.dormir,
    aleatorio: deps.aleatorio,
  });
}

function estadoDeErrorIA(error) {
  const directo = Number(error?.status);
  if (Number.isInteger(directo) && directo >= 400 && directo <= 599) return directo;
  const mensaje = String(error?.message ?? "");
  const coincidencia =
    mensaje.match(/respondió\s+(\d{3})\b/) ?? mensaje.match(/\b([45]\d{2})\b/);
  return coincidencia ? Number(coincidencia[1]) : null;
}

function rutaSnapshot(clinica, deps = {}) {
  const base = deps.snapshotDir ?? resolve(METRICAS_DIR, "_datos", "snapshots");
  return resolve(base, `snapshot-${clinica.key}.json`);
}

async function escribirJson(ruta, datos) {
  await mkdir(dirname(resolve(ruta)), { recursive: true });
  await writeFile(ruta, `${JSON.stringify(datos, null, 2)}\n`, "utf8");
}

function entradasModificadas(cacheInicial, cacheFinal, nombrePorId) {
  const nuevas = new Map();
  for (const [id, entrada] of cacheFinal) {
    const previa = cacheInicial.get(id);
    const cambio =
      !previa ||
      previa.veredicto !== entrada.veredicto ||
      (previa.evidencia ?? null) !== (entrada.evidencia ?? null) ||
      previa.metodo !== entrada.metodo ||
      previa.textoHash !== entrada.textoHash;
    if (!cambio) continue;
    nuevas.set(id, {
      paciente: nombrePorId.get(String(id)) ?? "",
      veredicto: entrada.veredicto,
      evidencia: entrada.evidencia ?? "",
      metodo: entrada.metodo,
      textoHash: entrada.textoHash,
    });
  }
  return nuevas;
}

async function procesarClinica(clinica, opciones, deps) {
  const leerLeads = deps.leerLeads;
  const leerMeta = deps.leerMeta;
  const leads = await leerLeads(clinica);
  const meta = await leerMeta(clinica);

  const filtroMeta = filtrarMetaDesde(meta, clinica?.desde);
  const atribuciones = atribuirLeads(leads, {
    campanas: filtroMeta.campanas,
    diario: filtroMeta.diario,
    excluidas: filtroMeta.excluidas,
  }).map((lead) => lead.atribucion);

  const leerCache =
    deps.leerCacheContactados ??
    ((sheetId) => leerCacheContactados(sheetId, { cliente: deps.cliente }));
  const cache = await leerCache(clinica.sheetId);
  const cacheInicial = new Map(
    [...cache].map(([id, entrada]) => [id, entrada ? { ...entrada } : entrada]),
  );

  const overrides = new Map();
  for (const [id, entrada] of cache) {
    if (String(entrada?.metodo ?? "").trim().toLowerCase() === "manual") {
      overrides.set(id, {
        veredicto: entrada.veredicto,
        evidencia: entrada.evidencia,
      });
    }
  }

  const clasificarBase = crearClasificadorIA(deps);
  const avisos = [];
  const avisar =
    typeof deps.imprimirAviso === "function"
      ? deps.imprimirAviso
      : (texto) => process.stderr.write(`${texto}\n`);
  const clasificarIA = clasificarBase
    ? async (lote) => {
        try {
          return await clasificarBase(lote);
        } catch (error) {
          const estado = estadoDeErrorIA(error);
          const detalle = estado === null ? "" : ` (${estado})`;
          const aviso = `[${clinica.key}] aviso: clasificador IA no disponible${detalle}; dudosos sin contar`;
          if (!avisos.includes(aviso)) {
            avisos.push(aviso);
            avisar(aviso);
          }
          return { resultados: [] };
        }
      }
    : null;
  const { resultados } = await resolverContactados(leads, {
    cache,
    overrides,
    clasificarIA,
  });

  if (!opciones.dryRun) {
    const nombrePorId = new Map(
      leads.map((lead) => [String(claveLead(lead) ?? ""), lead?.nombre ?? ""]),
    );
    const nuevas = entradasModificadas(cacheInicial, cache, nombrePorId);
    if (nuevas.size > 0) {
      const guardarCache =
        deps.guardarCacheContactados ??
        ((sheetId, entradas) =>
          guardarCacheContactados(sheetId, entradas, { cliente: deps.cliente }));
      await guardarCache(clinica.sheetId, nuevas);
    }
  }

  const informe = {
    dryRun: Boolean(opciones.dryRun),
    ...agregarMetricas({
      clinica,
      leads,
      meta,
      atribuciones,
      contactados: resultados,
    }),
    ...(avisos.length > 0 ? { avisos } : {}),
  };

  if (!opciones.dryRun) {
    const publicar = deps.publicarMetricas ?? publicarMetricas;
    const publicacion = await publicar(
      {
        sheetId: clinica.sheetId,
        tab: clinica.tabMetricas,
        tabla: informe,
        snapshotPath: rutaSnapshot(clinica, deps),
      },
      { cliente: deps.cliente },
    );
    informe.publicacion = publicacion;
  }

  return informe;
}

export async function ejecutarCli(argv = [], deps = {}) {
  const opciones = parsearArgs(argv);
  if (!opciones.todas && !opciones.clinica) {
    throw new Error("usá --clinica <key> o --todas");
  }
  if (opciones.todas && opciones.clinica) {
    throw new Error("--todas y --clinica son excluyentes");
  }

  const clinicas = opciones.todas ? CLINICAS : [obtenerClinica(opciones.clinica)];
  const entorno = {
    ...deps,
    leerLeads: deps.leerLeads ?? crearLectorLeadsDefecto(),
    leerMeta: deps.leerMeta ?? crearLectorMetaDefecto(),
  };

  const nombreActivas =
    deps.listarActivas ??
    (deps.leerLeads || deps.leerMeta ? null : listarCarpetasActivasPorDefecto);
  let carpetasActivas = null;
  if (nombreActivas) {
    try {
      carpetasActivas = await nombreActivas();
    } catch (error) {
      throw new Error(
        `no se pudo verificar la carpeta de clínicas activas: ${error?.message ?? String(error)}`,
      );
    }
  }

  const informes = {};
  const lista = [];
  const errores = [];
  const omitidas = [];
  const avisar =
    typeof deps.imprimirAviso === "function"
      ? deps.imprimirAviso
      : (texto) => process.stderr.write(`${texto}\n`);
  for (const clinica of clinicas) {
    if (carpetasActivas && !clinicaEstaActiva(clinica, carpetasActivas)) {
      avisar(`[${clinica.key}] no está en la carpeta de clínicas activas: no se actualiza`);
      omitidas.push({ clinica: clinica.key, motivo: "no está en la carpeta de clínicas activas" });
      if (!opciones.todas && !opciones.dryRun) {
        errores.push({
          clinica: clinica.key,
          codigo: "metrics-clinica-inactiva",
          mensaje: `${clinica.nombre} no está en la carpeta de clínicas activas`,
        });
      }
      continue;
    }
    if (clinica.soloLectura) {
      avisar(`[${clinica.key}] solo lectura: no se publica`);
      omitidas.push({ clinica: clinica.key, motivo: "solo lectura: no se publica" });
      if (!opciones.todas && !opciones.dryRun) {
        errores.push({
          clinica: clinica.key,
          codigo: "metrics-solo-lectura",
          mensaje: `${clinica.nombre} es solo lectura`,
        });
      }
      continue;
    }
    try {
      const clinicaEfectiva = opciones.tabPrueba
        ? { ...clinica, tabMetricas: TAB_METRICAS_PRUEBA }
        : clinica;
      if (opciones.formato) {
        const formatear = deps.formatearTab ?? formatearTab;
        const resultado = await formatear(
          { sheetId: clinicaEfectiva.sheetId, tab: clinicaEfectiva.tabMetricas },
          { cliente: deps.cliente },
        );
        informes[clinica.key] = resultado;
        lista.push(resultado);
        continue;
      }
      const informe = await procesarClinica(clinicaEfectiva, opciones, entorno);
      informes[clinica.key] = informe;
      lista.push(informe);
    } catch (error) {
      errores.push({
        clinica: clinica.key,
        codigo: error?.code ?? null,
        mensaje: error?.message ?? String(error),
      });
    }
  }

  let salida;
  if (opciones.todas) {
    salida = { clinicas: informes, errores, omitidas };
  } else {
    const key = clinicas[0].key;
    salida = informes[key] ?? { clinica: key, errores };
  }
  if (opciones.out) {
    await (deps.escribirArchivo ?? escribirJson)(opciones.out, salida);
  } else {
    const imprimir = deps.imprimir ?? ((texto) => process.stdout.write(texto));
    imprimir(`${JSON.stringify(salida, null, 2)}\n`);
  }
  return {
    exitCode: errores.length > 0 ? 1 : 0,
    salida,
    informes: lista,
    errores,
    omitidas,
  };
}

const esPrincipal = (() => {
  try {
    if (!process.argv[1]) return false;
    const actual = resolve(process.argv[1]).toLowerCase();
    const modulo = resolve(fileURLToPath(import.meta.url)).toLowerCase();
    return actual === modulo;
  } catch {
    return false;
  }
})();

if (esPrincipal) {
  try {
    const resultado = await ejecutarCli(process.argv.slice(2));
    if (resultado.exitCode) {
      for (const error of resultado.errores) {
        console.error(`[${error.clinica}] ${error.mensaje}`);
      }
      process.exit(resultado.exitCode);
    }
  } catch (error) {
    console.error(error?.message ?? String(error));
    process.exit(1);
  }
}
