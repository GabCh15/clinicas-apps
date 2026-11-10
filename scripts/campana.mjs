#!/usr/bin/env node
/**
 * Ejecutor de campañas de Meta · T3 (en seco), T4 (ejecución real), T9 (nombre
 * derivado) y T10 (--preparar).
 *
 *   node scripts/campana.mjs campaigns/planes/goi-alineadores.yaml --dry-run
 *   node scripts/campana.mjs campaigns/planes/goi-alineadores.yaml --execute
 *   node scripts/campana.mjs campaigns/planes/borrador.yaml --preparar
 *
 * Los caminos de seco y de ejecución arman el MISMO payload: valida el plan
 * contra el estándar (campaigns/estandar.yaml) y el contrato de la clínica
 * (campaigns/clinicas/<slug>.yaml). En seco no se llama a la red; al ejecutar se
 * crea campaña → conjuntos → creativos → anuncios, todo PAUSED, y si un paso
 * falla se deshace lo creado (S12: no hay híbrido).
 *
 * El nombre de la campaña y el de cada conjunto se derivan (S17): el plan no los
 * escribe. `--preparar` deja el plan en borrador a partir de los vídeos (S19).
 *
 * Códigos de salida: 0 ok · 1 el plan no cumple el estándar · 2 uso, lectura o
 * token · 3 la ejecución (o la preparación) falló y se deshizo (o no se escribió
 * el plan) · 4 falló y quedaron huérfanos.
 */

import { execFile } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { stringify as stringifyYaml } from "yaml";
import { RUTA_CREADOS, escribirComprobante } from "./lib/campana/comprobante.mjs";
import { cargarContrato, cargarEstandar, cargarPlan, RAIZ } from "./lib/campana/documentos.mjs";
import { ejecutarPlan } from "./lib/campana/ejecutar.mjs";
import { clienteMeta } from "./lib/campana/meta.mjs";
import { derivarNombres } from "./lib/campana/nombre.mjs";
import { construirPayload } from "./lib/campana/payload.mjs";
import {
  carpetaDeTrabajo,
  carpetaDeTranscripciones,
  necesitaSubida,
  prepararPlan,
} from "./lib/campana/preparar.mjs";
import {
  formatearEjecucion,
  formatearFallo,
  formatearFalloPreparacion,
  formatearPreparacion,
  formatearTexto,
} from "./lib/campana/texto.mjs";
import { validarPlan } from "./lib/campana/validar.mjs";

const USO = `uso: node scripts/campana.mjs <plan.yaml> (--dry-run | --execute | --preparar) [--json]

  --dry-run    arma el payload de la API sin llamar a la red: la campaña, cada
               conjunto con su targeting y cada anuncio con su creativo.
  --execute    crea en Meta, en este orden: campaña → conjuntos → creativos →
               anuncios. Todo queda en PAUSED. Si un paso falla se deshace lo
               creado en orden inverso y no queda nada (S12). Al terminar escribe
               campaigns/creados/<slug>-<AAAAMMDD-HHMM>.yaml con los ids.
  --preparar   deja el plan en borrador: baja los vídeos enlazados a la carpeta de
               trabajo, los transcribe con scripts/transcribir.py, sube los que no
               tengan video_id, propone un ángulo por anuncio y escribe el plan con
               sede, estructura, geografía, conjuntos y anuncios. El título y el
               texto principal quedan vacíos: los escribe el modelo leyendo la
               transcripción. En Meta no se crea nada salvo la subida de vídeos.
  --json       imprime como JSON el payload (en seco), el comprobante (al crear) o
               el plan preparado (con --preparar).
  --help       esta ayuda.

El nombre de la campaña y el de cada conjunto se DERIVAN (S17): el plan no los
declara y un \`nombre\` en el plan es error. Se componen con la clínica del
contrato (nombre_corto), la sede (sólo si la clínica tiene más de una), el motivo
del diccionario del estándar según la landing de la sede, el presupuesto, el canal
del plan (LANDING por defecto) y el periodo MESAAAA del reloj (NOV2026).

Para ejecutar (y para preparar con vídeos que subir) hace falta el token en la
variable de entorno META_ACCESS_TOKEN: nunca se lee del repo ni se imprime.

Sólo para pruebas: CAMPANA_API_URL cambia la URL de la API (por defecto
https://graph.facebook.com), CAMPANA_COMPROBANTES la carpeta de comprobantes,
CAMPANA_TRABAJO la carpeta de trabajo de --preparar, CAMPANA_FECHA la fecha del
periodo (ISO, por ejemplo 2026-11-20) y CAMPANA_PYTHON / CAMPANA_TRANSCRIPTOR el
intérprete y el script de transcripción.

Códigos de salida: 0 ok · 1 el plan no cumple el estándar · 2 uso, lectura o
token · 3 la ejecución falló y se deshizo (o la preparación falló y no se escribió
el plan) · 4 la ejecución falló y quedaron objetos huérfanos en la cuenta.`;

function salir(mensaje, codigo) {
  process.stderr.write(`${mensaje}\n`);
  process.exit(codigo);
}

/** Ruta legible: relativa al repo cuando está dentro, absoluta cuando no. */
function mostrar(ruta) {
  const relativa = relative(RAIZ, ruta);
  return relativa.startsWith("..") ? ruta : relativa.split(sep).join("/");
}

/** Fecha del periodo (S17): el reloj, o CAMPANA_FECHA en las pruebas. */
function fechaDelPeriodo() {
  const valor = process.env.CAMPANA_FECHA;
  if (valor === undefined || valor.trim() === "") return new Date();
  const fecha = new Date(valor);
  if (Number.isNaN(fecha.getTime())) salir(`CAMPANA_FECHA no es una fecha: ${valor}`, 2);
  return fecha;
}

/** Baja un enlace a la carpeta de trabajo. */
async function descargar({ url, destino }) {
  let respuesta;
  try {
    respuesta = await globalThis.fetch(url);
  } catch (error) {
    throw new Error(`no se pudo bajar ${url}: ${error?.message ?? error}`);
  }
  if (!respuesta.ok) throw new Error(`no se pudo bajar ${url}: la respuesta fue ${respuesta.status}`);
  const datos = Buffer.from(await respuesta.arrayBuffer());
  if (datos.length === 0) throw new Error(`la descarga de ${url} llegó vacía`);
  mkdirSync(dirname(destino), { recursive: true });
  writeFileSync(destino, datos);
}

const correrComando = promisify(execFile);

/** Transcribe con el script del repo, sin reescribirlo (S19). */
async function transcribir({ video, salida }) {
  const interprete = process.env.CAMPANA_PYTHON || "python";
  const script = process.env.CAMPANA_TRANSCRIPTOR || join(RAIZ, "scripts", "transcribir.py");
  try {
    await correrComando(interprete, [script, "--video", video, "--out", salida], {
      cwd: RAIZ,
      maxBuffer: 16 * 1024 * 1024,
    });
  } catch (error) {
    const detalle = String(error?.stderr || error?.message || error).trim();
    throw new Error(`el transcriptor falló: ${detalle}`);
  }
}

const OPCIONES = ["--dry-run", "--execute", "--preparar", "--json", "--help", "-h"];
const args = process.argv.slice(2);

if (args.includes("--help") || args.includes("-h")) {
  process.stdout.write(`${USO}\n`);
  process.exit(0);
}

const desconocidas = args.filter((arg) => arg.startsWith("-") && !OPCIONES.includes(arg));
if (desconocidas.length > 0) salir(`opción desconocida: ${desconocidas.join(", ")}\n\n${USO}`, 2);

const enSeco = args.includes("--dry-run");
const enReal = args.includes("--execute");
const enPreparar = args.includes("--preparar");
const comoJson = args.includes("--json");
const rutas = args.filter((arg) => !arg.startsWith("-"));

if (rutas.length === 0) salir(`falta el plan\n\n${USO}`, 2);
if (rutas.length > 1) salir(`un plan por vez: ${rutas.join(", ")}`, 2);

const modos = [
  enSeco ? "--dry-run" : null,
  enReal ? "--execute" : null,
  enPreparar ? "--preparar" : null,
].filter(Boolean);
if (modos.length > 1) {
  salir(
    `${modos.join(" y ")} no van juntos: --dry-run arma el payload, --execute lo crea y --preparar deja el plan en borrador\n\n${USO}`,
    2,
  );
}
if (modos.length === 0) {
  salir(
    `falta --dry-run (armar el payload sin crear nada), --execute (crear) o --preparar (dejar el plan en borrador)\n\n${USO}`,
    2,
  );
}

let estandar;
let plan;
let rutaPlan;
try {
  estandar = cargarEstandar();
  ({ plan, ruta: rutaPlan } = cargarPlan(rutas[0]));
} catch (error) {
  salir(`error leyendo el plan: ${error.message}`, 2);
}

const contrato = cargarContrato(plan?.clinica);

/** El plan nombra el vídeo por ruta relativa al repo; acá se resuelve. */
const rutaDeArchivo = (ruta) => resolve(RAIZ, ruta);

// El token se lee del entorno y no se toca la red hasta tenerlo (T4). En seco no
// hace falta; al preparar sólo si hay vídeos que subir.
const token = process.env.META_ACCESS_TOKEN;
const hayToken = typeof token === "string" && token.trim() !== "";

function exigirToken(que) {
  if (hayToken) return;
  salir(
    `falta META_ACCESS_TOKEN: ${que}. Exportalo en el entorno (una línea) y volvé a intentar; sin token no se toca la red.\n\n--dry-run sigue funcionando sin token.`,
    2,
  );
}

function cliente() {
  return clienteMeta({
    token,
    url: process.env.CAMPANA_API_URL || undefined,
    buscar: globalThis.fetch,
  });
}

// · --preparar (T10, S19) -----------------------------------------------------
if (enPreparar) {
  const errores = validarPlan({ plan, estandar, contrato }, { preparar: true });
  if (errores.length > 0) {
    const detalle = errores.map((e) => `  [${e.codigo}] ${e.ruta}: ${e.mensaje}`).join("\n");
    salir(
      `el pedido no cumple el esquema (${errores.length} error${errores.length === 1 ? "" : "es"}):\n${detalle}`,
      1,
    );
  }

  const rutaAbsoluta = resolve(RAIZ, rutaPlan);
  const trabajo = process.env.CAMPANA_TRABAJO
    ? resolve(RAIZ, process.env.CAMPANA_TRABAJO)
    : carpetaDeTrabajo(rutaPlan);
  const sube = necesitaSubida(plan);
  if (sube) exigirToken("hay vídeos sin video_id que subir a la cuenta");

  let resultado;
  try {
    resultado = await prepararPlan({
      plan,
      estandar,
      contrato,
      rutaPlan,
      carpetaTrabajo: trabajo,
      carpetaTranscripciones: carpetaDeTranscripciones(rutaPlan),
      cliente: sube ? cliente() : null,
      descargar,
      transcribir,
    });
  } catch (error) {
    process.stderr.write(`${formatearFalloPreparacion({ rutaPlan, error })}\n`);
    process.exit(3);
  }

  // El plan se escribe una sola vez y al final: si algo falló arriba, sigue como
  // estaba (ni a medias ni con ids inventados).
  try {
    writeFileSync(rutaAbsoluta, stringifyYaml(resultado.documento), "utf8");
  } catch (error) {
    process.stderr.write(
      `${formatearFalloPreparacion({
        rutaPlan,
        error: Object.assign(new Error(`no se pudo escribir el plan: ${error.message}`), {
          paso: "escritura",
          subidos: resultado.subidos,
        }),
      })}\n`,
    );
    process.exit(3);
  }

  if (comoJson) {
    process.stdout.write(
      `${JSON.stringify(
        {
          plan: rutaPlan,
          documento: resultado.documento,
          subidos: resultado.subidos,
          transcripciones: resultado.transcripciones,
          faltanTextos: resultado.faltanTextos,
        },
        null,
        2,
      )}\n`,
    );
  } else {
    process.stdout.write(`${formatearPreparacion({ rutaPlan, resultado })}\n`);
  }
  process.exit(0);
}

// · --dry-run y --execute -----------------------------------------------------
if (enReal) exigirToken("sin token no se crea nada");

// En seco no hace falta vídeo real; al ejecutar, sí: o `video_id` o un archivo
// que exista (se sube antes de crear nada).
const errores = validarPlan(
  { plan, estandar, contrato },
  { ejecutar: enReal, existeArchivo: (ruta) => existsSync(rutaDeArchivo(ruta)) },
);
if (errores.length > 0) {
  const detalle = errores.map((e) => `  [${e.codigo}] ${e.ruta}: ${e.mensaje}`).join("\n");
  salir(
    `el plan no cumple el estándar (${errores.length} error${errores.length === 1 ? "" : "es"}):\n${detalle}`,
    1,
  );
}

const fecha = fechaDelPeriodo();
const payload = construirPayload({ plan, estandar, contrato, fecha });

if (enSeco) {
  const derivado = derivarNombres({ plan, estandar, contrato, fecha });
  process.stdout.write(
    comoJson
      ? `${JSON.stringify(payload, null, 2)}\n`
      : `${formatearTexto(payload, { plan: rutaPlan, derivado })}\n`,
  );
  process.exit(0);
}

const resultado = await ejecutarPlan({
  payload,
  cliente: cliente(),
  resolverArchivo: rutaDeArchivo,
});

if (!resultado.ok) {
  process.stderr.write(`${formatearFallo({ resultado, plan: rutaPlan })}\n`);
  process.exit(resultado.fallos.length > 0 ? 4 : 3);
}

const carpeta = process.env.CAMPANA_COMPROBANTES || RUTA_CREADOS;
let comprobante;
try {
  comprobante = escribirComprobante({ carpeta, plan: rutaPlan, payload, ids: resultado.ids });
} catch (error) {
  // La campaña existe en la cuenta y no hay comprobante: se dice tal cual, con
  // los ids a la vista, para no perder el rastro de lo creado.
  process.stderr.write(
    `${formatearEjecucion({ resultado, plan: rutaPlan, payload })}\n\n` +
      `no se pudo escribir el comprobante en ${mostrar(carpeta)}: ${error.message}\n` +
      "la campaña quedó creada y PAUSED en la cuenta: guardá los ids de arriba a mano.\n",
  );
  process.exit(3);
}

process.stdout.write(
  comoJson
    ? `${JSON.stringify(comprobante.documento, null, 2)}\n`
    : `${formatearEjecucion({ resultado, plan: rutaPlan, payload, comprobante: mostrar(comprobante.ruta) })}\n`,
);

// Salida explícita: la conexión abierta con la API no debe dejar el proceso colgado.
process.exit(0);
