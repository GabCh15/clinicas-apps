#!/usr/bin/env node
/**
 * Ejecutor de campañas de Meta · T3 (en seco) y T4 (ejecución real).
 *
 *   node scripts/campana.mjs campaigns/planes/goi-alineadores.yaml --dry-run
 *   node scripts/campana.mjs campaigns/planes/goi-alineadores.yaml --execute
 *
 * Los dos caminos arman el MISMO payload: valida el plan contra el estándar
 * (campaigns/estandar.yaml) y el contrato de la clínica
 * (campaigns/clinicas/<slug>.yaml). En seco no se llama a la red; al ejecutar se
 * crea campaña → conjuntos → creativos → anuncios, todo PAUSED, y si un paso
 * falla se deshace lo creado (S12: no hay híbrido).
 *
 * Códigos de salida: 0 ok · 1 el plan no cumple el estándar · 2 uso, lectura o
 * token · 3 la ejecución falló y se deshizo · 4 falló y quedaron huérfanos.
 */

import { existsSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import { RUTA_CREADOS, escribirComprobante } from "./lib/campana/comprobante.mjs";
import { cargarContrato, cargarEstandar, cargarPlan, RAIZ } from "./lib/campana/documentos.mjs";
import { ejecutarPlan } from "./lib/campana/ejecutar.mjs";
import { clienteMeta } from "./lib/campana/meta.mjs";
import { construirPayload } from "./lib/campana/payload.mjs";
import { formatearEjecucion, formatearFallo, formatearTexto } from "./lib/campana/texto.mjs";
import { validarPlan } from "./lib/campana/validar.mjs";

const USO = `uso: node scripts/campana.mjs <plan.yaml> (--dry-run | --execute) [--json]

  --dry-run  arma el payload de la API sin llamar a la red: la campaña, cada
             conjunto con su targeting y cada anuncio con su creativo.
  --execute  crea en Meta, en este orden: campaña → conjuntos → creativos →
             anuncios. Todo queda en PAUSED. Si un paso falla se deshace lo
             creado en orden inverso y no queda nada (S12). Al terminar escribe
             campaigns/creados/<slug>-<AAAAMMDD-HHMM>.yaml con los ids.
  --json     imprime como JSON el payload (en seco) o el comprobante (al crear).
  --help     esta ayuda.

Para ejecutar hace falta el token en la variable de entorno META_ACCESS_TOKEN:
nunca se lee del repo ni se imprime. Sin --dry-run ni --execute no se crea nada.

Sólo para pruebas: CAMPANA_API_URL cambia la URL de la API (por defecto
https://graph.facebook.com) y CAMPANA_COMPROBANTES la carpeta de comprobantes.

Códigos de salida: 0 ok · 1 el plan no cumple el estándar · 2 uso, lectura o
token · 3 la ejecución falló y se deshizo · 4 la ejecución falló y quedaron
objetos huérfanos en la cuenta.`;

function salir(mensaje, codigo) {
  process.stderr.write(`${mensaje}\n`);
  process.exit(codigo);
}

/** Ruta legible: relativa al repo cuando está dentro, absoluta cuando no. */
function mostrar(ruta) {
  const relativa = relative(RAIZ, ruta);
  return relativa.startsWith("..") ? ruta : relativa.split(sep).join("/");
}

const OPCIONES = ["--dry-run", "--execute", "--json", "--help", "-h"];
const args = process.argv.slice(2);

if (args.includes("--help") || args.includes("-h")) {
  process.stdout.write(`${USO}\n`);
  process.exit(0);
}

const desconocidas = args.filter((arg) => arg.startsWith("-") && !OPCIONES.includes(arg));
if (desconocidas.length > 0) salir(`opción desconocida: ${desconocidas.join(", ")}\n\n${USO}`, 2);

const enSeco = args.includes("--dry-run");
const enReal = args.includes("--execute");
const comoJson = args.includes("--json");
const rutas = args.filter((arg) => !arg.startsWith("-"));

if (rutas.length === 0) salir(`falta el plan\n\n${USO}`, 2);
if (rutas.length > 1) salir(`un plan por vez: ${rutas.join(", ")}`, 2);
if (enSeco && enReal) {
  salir(`--dry-run y --execute no van juntos: uno arma el payload y el otro lo crea\n\n${USO}`, 2);
}
if (!enSeco && !enReal) {
  salir(`falta --dry-run (armar el payload sin crear nada) o --execute (crear)\n\n${USO}`, 2);
}

// El token se lee del entorno y no se toca la red hasta tenerlo (T4).
const token = process.env.META_ACCESS_TOKEN;
if (enReal && (typeof token !== "string" || token.trim() === "")) {
  salir(
    "falta META_ACCESS_TOKEN: el ejecutor no lee el token del repo. Exportalo en el entorno (una línea) y volvé a intentar; sin token no se crea nada.\n\n--dry-run sigue funcionando sin token.",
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

const payload = construirPayload({ plan, estandar, contrato });

if (enSeco) {
  process.stdout.write(
    comoJson
      ? `${JSON.stringify(payload, null, 2)}\n`
      : `${formatearTexto(payload, { plan: rutaPlan })}\n`,
  );
  process.exit(0);
}

const cliente = clienteMeta({
  token,
  url: process.env.CAMPANA_API_URL || undefined,
  buscar: globalThis.fetch,
});

const resultado = await ejecutarPlan({ payload, cliente, resolverArchivo: rutaDeArchivo });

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
