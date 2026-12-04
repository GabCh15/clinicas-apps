#!/usr/bin/env node
/**
 * `npm run smoke` — smoke de las landings con campaña viva, sobre ego-lite.
 *
 *   npm run smoke                                  # producción, landings obligatorias
 *   npm run smoke -- --local                       # contra http://localhost:4321
 *   npm run smoke -- --url-goi-estetica=http://localhost:4321 goi-estetica
 *   npm run smoke -- kp-dental                     # sólo una clínica
 *   npm run smoke -- --opcionales                  # incluye la landing en borrador
 *   npm run smoke -- --timeout=45000               # navegación más lenta (build en frío)
 *
 * Qué comprueba cada landing (todas obligatorias para el verde):
 *   1. el documento responde 200,
 *   2. el destino final es el declarado en `landings.config.mjs`,
 *   3. cero errores de consola y cero excepciones de página,
 *   4. la respuesta de /api/lead es 200 y trae `lead_id`,
 *   5. la fila aparece en la hoja — sólo si hay credenciales; si no, se marca
 *      «no verificable» (decisión del dueño, Q2B).
 *
 * No borra filas: cada alta de prueba se reporta con su `lead_id` y su teléfono
 * para limpiarla a mano.
 *
 * Este proceso es Node normal: resuelve las bases, lanza `ego-browser nodejs`
 * con el recorrido y, al volver, lee la hoja y decide el veredicto.
 */
import { spawnSync } from "node:child_process";
import { cargarCredenciales, verificarFila } from "./hoja.mjs";
import { LANDINGS } from "./landings.config.mjs";
import { altaEnMemoria, codigoSalida, esBaseLocal, evaluarLanding, resolverBases, resumir } from "./plan.mjs";

const MARCA = "__EGO_SMOKE__";
const URL_RECORRIDO = new URL("./landings.mjs", import.meta.url).href;
const TIEMPO_MAXIMO_EGO_MS = 15 * 60 * 1000;

function argumentos() {
  const argv = process.argv.slice(2);
  const timeoutCrudo = argv.find((token) => token.startsWith("--timeout="));
  const timeoutMs = timeoutCrudo ? Number(timeoutCrudo.slice("--timeout=".length)) : 30_000;
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1_000) {
    console.error(`smoke: --timeout debe ser un número de milisegundos (recibido: ${timeoutCrudo})`);
    process.exit(2);
  }
  return { argv: argv.filter((token) => !token.startsWith("--timeout=")), timeoutMs };
}

/** El recorrido corre dentro de ego-lite, con la configuración ya resuelta. */
function guionDeEgo({ seleccion, timeoutMs, telefono }) {
  const configuracion = JSON.stringify({ seleccion, timeoutMs, telefono });
  return [
    `const { ejecutar } = await import(${JSON.stringify(URL_RECORRIDO)});`,
    `const resultados = await ejecutar(Object.assign(${configuracion}, { taskSpace, listTaskSpaces, avisar: (linea) => console.log(linea) }));`,
    `console.log(${JSON.stringify(MARCA)} + JSON.stringify(resultados));`,
    "",
  ].join("\n");
}

function leerResultados(salida) {
  for (const linea of String(salida).split(/\r?\n/)) {
    if (linea.startsWith(MARCA)) return JSON.parse(linea.slice(MARCA.length));
  }
  return null;
}

async function main() {
  const { argv, timeoutMs } = argumentos();
  const { seleccion, errores } = resolverBases(LANDINGS, argv);
  if (errores.length > 0) {
    for (const error of errores) console.error(`smoke: ${error}`);
    process.exit(2);
  }
  if (seleccion.length === 0) {
    console.error("smoke: no hay ninguna landing que recorrer");
    process.exit(2);
  }

  console.log(`smoke · ${seleccion.length} landing(s)`);
  for (const { landing, base } of seleccion) {
    console.log(`  · ${landing.clave}: ${base}${landing.ruta}?test=1`);
  }

  // Un móvil distinto por corrida (formato válido, 9 dígitos): identifica la
  // fila de ESTA ejecución y no se confunde con la de ayer.
  const telefono = `600${String(Date.now() % 1_000_000).padStart(6, "0")}`;
  console.log(`smoke · teléfono de prueba: ${telefono}`);

  const ego = spawnSync("ego-browser", ["nodejs"], {
    input: guionDeEgo({ seleccion, timeoutMs, telefono }),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout: TIEMPO_MAXIMO_EGO_MS,
  });

  if (ego.error) {
    const motivo = String(ego.error.message ?? ego.error);
    if (motivo.includes("ENOENT")) {
      console.error("smoke: ego-browser no está en el PATH. Instálalo (skill ego-browser) o ejecuta desde una shell donde exista.");
    } else {
      console.error(`smoke: no se pudo lanzar ego-lite: ${motivo}`);
    }
    process.exit(3);
  }

  const resultados = leerResultados(ego.stdout) ?? leerResultados(ego.stderr);
  if (!resultados) {
    console.error("smoke: ego-lite no devolvió resultados. Salida:");
    console.error(String(ego.stderr || ego.stdout || "").trim().split(/\r?\n/).slice(-30).join("\n"));
    process.exit(3);
  }

  const credenciales = cargarCredenciales();
  const evaluados = [];
  for (const { landing, base, observacion, leadId, telefono: telefonoCorrida } of resultados) {
    let hoja;
    if (observacion?.fallo) {
      hoja = { estado: "no-verificable", motivo: "el recorrido no llegó a enviar" };
    } else if (esBaseLocal(base)) {
      // Q2B: en local el servidor de desarrollo resuelve el alta en memoria y
      // no escribe en la hoja real; la fila se declara no verificable.
      hoja = { estado: "no-verificable", motivo: "corrida local: el servidor de desarrollo no escribe en la hoja real" };
    } else if (altaEnMemoria(observacion.peticiones)) {
      hoja = { estado: "no-verificable", motivo: "el backend resolvió el alta en memoria (mock): nada llegó a la hoja" };
    } else {
      hoja = await verificarFila({
        credenciales,
        hoja: landing.hoja,
        leadId,
        telefono: telefono ?? telefonoCorrida,
      });
    }
    evaluados.push({
      landing,
      leadId,
      telefono,
      hoja,
      evaluacion: evaluarLanding(landing, observacion, { hoja, local: esBaseLocal(base) }),
    });
  }

  console.log("\nsmoke · resultado por landing");
  for (const linea of resumir(evaluados)) console.log(linea);

  const verdes = evaluados.filter(({ evaluacion }) => evaluacion.estado === "verde").length;
  const obligatorias = evaluados.filter(({ landing }) => !landing.opcional).length;
  console.log(`\nsmoke · ${verdes}/${evaluados.length} en verde (${obligatorias} obligatorias)`);
  if (!credenciales) {
    console.log("smoke · sin credenciales de Google: la fila en la hoja queda como «no verificable» en todas las landings");
  }

  process.exit(codigoSalida(evaluados));
}

main().catch((error) => {
  console.error(`smoke: ${error?.stack ?? error}`);
  process.exit(3);
});
