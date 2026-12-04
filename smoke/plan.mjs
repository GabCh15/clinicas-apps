/**
 * Lógica determinista del smoke: resolución de bases, destino esperado,
 * veredicto por landing, resumen y código de salida. Sin navegador y sin ego-lite
 * aquí dentro: eso vive en `arnes.mjs`, y así esto se puede probar con vitest.
 */
import { pasosDe } from "./landings.config.mjs";

export const BASE_LOCAL = "http://localhost:4321";

/**
 * Resuelve qué landings se recorren y contra qué base.
 *
 * - sin argumentos: todas las obligatorias, contra el host de producción de su clínica.
 * - `--local`: todas contra `http://localhost:4321` (el `npm run dev:<clínica>` ya corriendo).
 * - `--url-<clave>=<base>`: sólo esa landing; gana sobre `--local`.
 * - `--opcionales`: añade las landings en borrador (hoy, Trinidad).
 * - un argumento suelto filtra por clave o por clínica (`kp-dental`, `goi-estetica`).
 *
 * Devuelve `{ seleccion: [{ landing, base }], errores }`. Un argumento que no
 * existe es un error explícito: nunca una lista vacía que parezca un aprobado.
 */
export function resolverBases(landings, argv) {
  const errores = [];
  const overrides = new Map();
  const filtros = [];
  let local = false;
  let conOpcionales = false;
  const claves = landings.map((landing) => landing.clave).join(", ");

  for (const token of argv) {
    if (token === "--local") {
      local = true;
      continue;
    }
    if (token === "--opcionales") {
      conOpcionales = true;
      continue;
    }
    if (token.startsWith("--url-")) {
      const separador = token.indexOf("=");
      const clave = separador === -1 ? token.slice("--url-".length) : token.slice("--url-".length, separador);
      const base = separador === -1 ? "" : token.slice(separador + 1);
      if (!clave || !base) {
        errores.push(`argumento inválido: ${token} (forma: --url-<clave>=<base>)`);
        continue;
      }
      if (!landings.some((landing) => landing.clave === clave)) {
        errores.push(`--url-${clave}: no existe esa landing (claves: ${claves})`);
        continue;
      }
      overrides.set(clave, base.replace(/\/+$/, ""));
      continue;
    }
    if (token.startsWith("-")) {
      errores.push(`argumento desconocido: ${token}`);
      continue;
    }
    filtros.push(token);
  }

  for (const filtro of filtros) {
    const existe = landings.some((landing) => landing.clave === filtro || landing.clinica === filtro);
    if (!existe) errores.push(`landing desconocida: ${filtro} (claves: ${claves})`);
  }

  const seleccion = landings
    .filter((landing) => {
      const nombrada = filtros.includes(landing.clave) || filtros.includes(landing.clinica);
      if (filtros.length > 0) return nombrada;
      return conOpcionales || !landing.opcional;
    })
    .map((landing) => ({
      landing,
      base: overrides.get(landing.clave) ?? (local ? BASE_LOCAL : landing.host),
    }));

  return { seleccion, errores };
}

/**
 * Sustituye `{{TELEFONO}}` por el teléfono de ESTA corrida.
 *
 * El teléfono es único por ejecución (misma forma que un móvil español) para
 * que la fila de la hoja se pueda identificar sin confundirla con la de una
 * corrida anterior; la configuración original no se toca.
 */
export function sustituirTelefono(campos, telefono) {
  return (campos ?? []).map((campo) =>
    campo.valor === "{{TELEFONO}}" ? { ...campo, valor: telefono } : { ...campo },
  );
}

/** ¿La base es un servidor de desarrollo local? */
export function esBaseLocal(base) {
  try {
    const { hostname } = new URL(String(base));
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
  } catch {
    return false;
  }
}

/**
 * ¿La URL final es el destino declarado?
 *
 * Se compara la ruta (sin barra final: `/gracias-cordoba/` y
 * `/gracias-cordoba` son la misma página) y los parámetros declarados, que
 * tienen que estar todos. Un parámetro declarado sin valor (`/preguntas?lead_id=`)
 * exige que el parámetro exista, con cualquier valor; las claves extra que
 * añade la red (utm, fbclid…) no estorban.
 */
export function coincideEspera(urlFinal, espera) {
  const base = "http://smoke.invalid";
  let final;
  let esperado;
  try {
    final = new URL(String(urlFinal), base);
    esperado = new URL(String(espera), base);
  } catch {
    return false;
  }
  const ruta = (ruta) => ruta.replace(/\/+$/, "") || "/";
  if (ruta(final.pathname) !== ruta(esperado.pathname)) return false;
  for (const [clave, valor] of esperado.searchParams) {
    if (!final.searchParams.has(clave)) return false;
    if (valor !== "" && final.searchParams.get(clave) !== valor) return false;
  }
  return true;
}

/** Peticiones al endpoint de altas (las únicas que cuentan para el veredicto). */
export function postsDeAlta(peticiones) {
  return (peticiones ?? []).filter(
    (peticion) => String(peticion.metodo ?? "").toUpperCase() === "POST" && /\/api\/lead\b/.test(String(peticion.url ?? "")),
  );
}

/**
 * ¿El backend resolvió el alta en memoria? (`mock: true`, con SHEETS_MOCK=1 o en
 * desarrollo sin credenciales). Entonces NADA llegó a la hoja y la fila no se
 * puede verificar: no es un rojo de la landing.
 */
export function altaEnMemoria(peticiones) {
  return postsDeAlta(peticiones).some((peticion) => peticion.cuerpo?.mock === true);
}

/**
 * Veredicto de una landing. Verde sólo si se cumplen TODAS las condiciones
 * obligatorias: HTTP 200, destino esperado, cero errores de consola y de página,
 * un POST por paso con `lead_id`, y la fila en la hoja cuando hay credenciales.
 *
 * `hoja` (opcional, lo resuelve `run.mjs` en Node) es
 * `{ estado: "encontrada" | "ausente" | "no-verificable", fila?, motivo? }`.
 */
export function evaluarLanding(landing, observacion, { hoja, local = false } = {}) {
  const causas = [];
  const notas = [];
  const pasos = pasosDe(landing);

  if (observacion?.fallo) {
    return {
      estado: "rojo",
      causas: [String(observacion.fallo)],
      notas,
      opcional: Boolean(landing.opcional),
    };
  }

  const status = Number(observacion?.status ?? 0);
  if (status !== 200) {
    causas.push(status > 0 ? `HTTP ${status} en ${landing.ruta}` : `sin código HTTP en ${landing.ruta}`);
  }

  if (!coincideEspera(observacion?.urlFinal, landing.espera)) {
    causas.push(`la URL final ${observacion?.urlFinal ?? "(sin URL)"} no es la esperada (${landing.espera})`);
  }

  for (const mensaje of observacion?.errores ?? []) {
    causas.push(`error de consola: ${mensaje}`);
  }
  for (const mensaje of observacion?.excepciones ?? []) {
    causas.push(`excepción en la página: ${mensaje}`);
  }

  const posts = postsDeAlta(observacion?.peticiones);
  if (posts.length !== pasos.length) {
    causas.push(`se esperaban ${pasos.length} POST a /api/lead y hubo ${posts.length}`);
  }
  for (const post of posts) {
    if (Number(post.status) !== 200) {
      causas.push(`POST /api/lead respondió ${post.status || "(sin respuesta)"}`);
    }
  }
  // Identidad del alta. La mayoría de flujos NO devuelve `lead_id` en el
  // cuerpo (`handleLeadRequest` cierra con `{ ok, redirect }`): el alta se
  // identifica entonces por la fila de la hoja, que es la misma prueba de
  // persistencia. Sin id y sin fila no hay manera de saber que el lead existe.
  const traeId = posts.some((post) => typeof post.cuerpo?.lead_id === "string" && post.cuerpo.lead_id.length > 0);
  if (!traeId && hoja?.estado === "encontrada") {
    notas.push(`alta identificada por la fila ${hoja.fila} de la hoja «${landing.hoja.tab}» (la respuesta no trae lead_id)`);
  } else if (!traeId && hoja?.estado === "no-verificable") {
    // Decisión del dueño (Q2B): si esta corrida no puede leer la hoja, la fila
    // se marca no verificable y no se rompe el veredicto.
    notas.push(`lead_id y fila no verificables: esta corrida no puede leer la hoja (${hoja.motivo ?? "sin credenciales"})`);
  } else if (!traeId && local && !hoja) {
    // Sin credenciales en desarrollo no se puede exigir prueba de persistencia:
    // el servidor de desarrollo resuelve el alta en memoria.
    notas.push("lead_id y fila no verificables: corrida local sin credenciales de hoja");
  } else if (!traeId) {
    causas.push("ninguna respuesta de /api/lead trajo lead_id");
  }

  const envio = observacion?.envio;
  if (envio) {
    if (envio.boton?.deshabilitado !== true) {
      causas.push("el botón de envío no se deshabilita mientras envía");
    }
    if (landing.envio?.ariaBusy && envio.boton?.ariaBusy !== "true") {
      causas.push("el botón no marca aria-busy mientras envía");
    }
    if (landing.envio?.etiqueta && envio.boton?.etiqueta !== landing.envio.etiqueta) {
      causas.push(
        `el botón no muestra «${landing.envio.etiqueta}» mientras envía (mostró «${envio.boton?.etiqueta ?? ""}»)`,
      );
    }
    if (typeof envio.altasDespues === "number" && envio.altasDespues !== envio.altasAntes) {
      causas.push(`el segundo clic abrió otra alta a /api/lead (${envio.altasDespues} altas)`);
    }
  }

  // Píxel de Meta: la marca que `PixelManager` deja en la página. Se exige en
  // las dos direcciones —que el evento esperado esté y que el prohibido no—
  // porque el fallo real no fue «no dispara»: fue disparar donde no tocaba
  // (una landing metiendo la cuota y el píxel de otra clínica).
  const pixel = landing.pixel;
  if (pixel) {
    const eventos = (observacion?.pixelEventos ?? []).map((evento) =>
      typeof evento === "string" ? evento : evento?.nombre,
    );
    const seDisparo = (nombre) => eventos.includes(nombre);
    for (const nombre of pixel.espera ?? []) {
      if (!seDisparo(nombre)) {
        const vistos = eventos.length > 0 ? `disparó: ${eventos.join(", ")}` : "no disparó ningún evento";
        causas.push(`no se disparó el evento «${nombre}» del píxel (${vistos})`);
      }
    }
    for (const nombre of pixel.prohibe ?? []) {
      if (seDisparo(nombre)) {
        causas.push(`se disparó el evento «${nombre}» del píxel y no debía`);
      }
    }
    if (causas.length === 0) {
      notas.push(`píxel: ${(pixel.espera ?? []).join(", ") || "sin eventos exigidos"} ✓`);
    }
  }

  if (hoja?.estado === "ausente") {
    causas.push(`la fila no aparece en la hoja «${landing.hoja.tab}»${hoja.motivo ? `: ${hoja.motivo}` : ""}`);
  } else if (hoja?.estado === "no-verificable") {
    notas.push(`fila no verificable en la hoja «${landing.hoja.tab}»: ${hoja.motivo ?? "sin credenciales"}`);
  } else if (hoja?.estado === "encontrada") {
    notas.push(`fila ${hoja.fila} en la hoja «${landing.hoja.tab}»`);
  }

  return {
    estado: causas.length > 0 ? "rojo" : "verde",
    causas,
    notas,
    opcional: Boolean(landing.opcional),
  };
}

/** Líneas del resumen final, una o dos por landing. */
export function resumir(resultados) {
  const lineas = [];
  for (const { landing, evaluacion, leadId, telefono } of resultados) {
    const etiqueta = evaluacion.opcional ? `${evaluacion.estado} (opcional)` : evaluacion.estado;
    lineas.push(`${landing.clave} · ${landing.clinica} ${landing.ruta} · ${etiqueta}`);
    for (const nota of evaluacion.notas ?? []) lineas.push(`  · ${nota}`);
    for (const causa of evaluacion.causas ?? []) lineas.push(`  · ${causa}`);
    // La limpieza manual sólo tiene sentido si el alta llegó a una hoja real.
    const enLaHoja = (evaluacion.notas ?? []).some((nota) => /^fila \d+ en la hoja/.test(nota));
    if (enLaHoja) {
      lineas.push(
        `  · fila de prueba: lead_id ${leadId ?? "(sin id)"} · teléfono ${telefono ?? "(sin teléfono)"} — no se borra: límpiala a mano`,
      );
    } else if (leadId) {
      lineas.push(`  · alta de prueba: lead_id ${leadId} · teléfono ${telefono ?? "(sin teléfono)"} — no llegó a la hoja (local o mock)`);
    }
  }
  return lineas;
}

/** Exit code: 1 si alguna landing OBLIGATORIA está roja. */
export function codigoSalida(resultados) {
  return resultados.some(({ evaluacion }) => evaluacion.estado === "rojo" && !evaluacion.opcional) ? 1 : 0;
}
