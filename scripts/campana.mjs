#!/usr/bin/env node
/**
 * Ejecutor de campañas de Meta · T3 (en seco).
 *
 *   node scripts/campana.mjs campaigns/planes/kp-moratalaz.yaml --dry-run [--json]
 *
 * Valida el plan contra el estándar (campaigns/estandar.yaml) y el contrato de
 * la clínica (campaigns/clinicas/<slug>.yaml) y arma el payload exacto que se
 * enviaría a la API. NO llama a la red: la ejecución real es T4.
 *
 * Códigos de salida: 0 ok · 1 el plan no cumple el estándar · 2 uso o lectura.
 */

import { cargarContrato, cargarEstandar, cargarPlan } from "./lib/campana/documentos.mjs";
import { construirPayload } from "./lib/campana/payload.mjs";
import { formatearTexto } from "./lib/campana/texto.mjs";
import { validarPlan } from "./lib/campana/validar.mjs";

const USO = `uso: node scripts/campana.mjs <plan.yaml> --dry-run [--json]

  --dry-run  arma el payload de la API sin llamar a la red: la campaña, cada
             conjunto con su targeting y cada anuncio con su creativo.
  --json     imprime ese mismo payload como JSON (para tests y diffs).
  --help     esta ayuda.

La ejecución real contra la API de Meta (T4) todavía no está implementada: sin
--dry-run el comando no crea nada.`;

function salir(mensaje, codigo) {
  process.stderr.write(`${mensaje}\n`);
  process.exit(codigo);
}

const OPCIONES = ["--dry-run", "--json", "--help", "-h"];
const args = process.argv.slice(2);

if (args.includes("--help") || args.includes("-h")) {
  process.stdout.write(`${USO}\n`);
  process.exit(0);
}

const desconocidas = args.filter((arg) => arg.startsWith("-") && !OPCIONES.includes(arg));
if (desconocidas.length > 0) salir(`opción desconocida: ${desconocidas.join(", ")}\n\n${USO}`, 2);

const enSeco = args.includes("--dry-run");
const comoJson = args.includes("--json");
const rutas = args.filter((arg) => !arg.startsWith("-"));

if (rutas.length === 0) salir(`falta el plan\n\n${USO}`, 2);
if (rutas.length > 1) salir(`un plan por vez: ${rutas.join(", ")}`, 2);
if (!enSeco) {
  salir("sólo --dry-run: la ejecución real contra la API de Meta (T4) no está implementada", 2);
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

const errores = validarPlan({ plan, estandar, contrato });
if (errores.length > 0) {
  const detalle = errores.map((e) => `  [${e.codigo}] ${e.ruta}: ${e.mensaje}`).join("\n");
  salir(
    `el plan no cumple el estándar (${errores.length} error${errores.length === 1 ? "" : "es"}):\n${detalle}`,
    1,
  );
}

const payload = construirPayload({ plan, estandar, contrato });
process.stdout.write(
  comoJson
    ? `${JSON.stringify(payload, null, 2)}\n`
    : `${formatearTexto(payload, { plan: rutaPlan })}\n`,
);
