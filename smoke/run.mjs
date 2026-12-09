#!/usr/bin/env node
/**
 * `npm run smoke` — smoke de las landings con campaña viva, sobre Playwright.
 *
 *   npm run smoke                                  # producción, landings obligatorias
 *   npm run smoke -- --local                       # contra http://localhost:4321
 *   npm run smoke -- --url-goi-estetica=http://localhost:4321 goi-estetica
 *   npm run smoke -- kp-dental                     # sólo una clínica
 *   npm run smoke -- --opcionales                  # incluye las entradas marcadas `opcional` con su razón
 *   npm run smoke -- --timeout=45000               # navegación más lenta (build en frío)
 *   npm run smoke -- --espera=0                    # sin ritmo entre landing y landing (por defecto 2.000 ms)
 *
 * Qué comprueba cada landing (todas obligatorias para el verde):
 *   1. el documento responde 200,
 *   2. el destino final es el declarado en `landings.config.mjs`,
 *   3. cero errores de consola y cero excepciones de página,
 *   4. la respuesta de /api/lead es 200 y trae `lead_id`,
 *   5. la fila aparece en la hoja — sólo si hay credenciales; si no, se marca
 *      «no verificable» (decisión del dueño, Q2B).
 *
 * El POST a /api/lead SE OBSERVA, no se infiere: `arnes.mjs` espera la
 * respuesta de la red y lee su estado y su cuerpo. Antes se deducía de la URL
 * final y del píxel, y «no salió ninguna petición» podía significar tres cosas
 * distintas (no hubo clic, la isla no había hidratado, o el servidor contestó
 * con un error). El rojo lleva ahora la respuesta real: estado, cuerpo del
 * error y `lead_id` cuando lo hay.
 *
 * Además del camino feliz recorre las `variantes` que declare cada landing
 * (financiación que no califica, honeypot, email vacío, teléfono inválido… o un
 * cuestionario multipaso entero declarado con `pasos`) con SU resultado
 * esperado: destino, fila sí/no y eventos de píxel exigidos o prohibidos. Cada
 * envío usa un teléfono propio para que «no debe escribir fila» se pueda
 * comprobar de verdad.
 *
 * Oculta cada fila de prueba en cuanto comprueba que está escrita (`hiddenByUser`,
 * con el `sheetId` real de la pestaña), para que la clínica no la vea en su cola.
 * No la borra: cada alta de prueba se reporta con su `lead_id` y su teléfono, y
 * se limpia con `npm run smoke:limpiar -- --telefono=…`. Si el ocultado falla, se
 * avisa en las notas y la fila se verifica igual.
 *
 * Este proceso es Node normal: resuelve las bases, recorre las landings con
 * Playwright en este mismo proceso, lee la hoja y decide el veredicto.
 */
import { ALCANCE_ESCRITURA, cargarCredenciales, ocultarFila, tokenDeAcceso, verificarAusenciaFila, verificarFila } from "./hoja.mjs";
import { LANDINGS, QUERY_SMOKE } from "./landings.config.mjs";
import { ejecutar } from "./landings.mjs";
import { consultaConMarcador, evaluarClicWhatsApp, verificarFilaWhatsApp, WHATSAPP_TAB } from "./whatsapp.mjs";
import {
  codigoSalida,
  esBaseLocal,
  esOpcional,
  evaluarLanding,
  evaluarVariante,
  motivoSinLecturaDeHoja,
  resolverBases,
  resumir,
  telefonosDeCorrida,
} from "./plan.mjs";

function argumentos() {
  const argv = process.argv.slice(2);
  const timeoutCrudo = argv.find((token) => token.startsWith("--timeout="));
  const timeoutMs = timeoutCrudo ? Number(timeoutCrudo.slice("--timeout=".length)) : 30_000;
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1_000) {
    console.error(`smoke: --timeout debe ser un número de milisegundos (recibido: ${timeoutCrudo})`);
    process.exit(2);
  }
  // Ritmo entre landings (no es un reintento): lo aplica el arnés entre una
  // landing y la siguiente. Por defecto lo decide `arnes.mjs` (2.000 ms).
  const esperaCrudo = argv.find((token) => token.startsWith("--espera="));
  const esperaMs = esperaCrudo ? Number(esperaCrudo.slice("--espera=".length)) : undefined;
  if (esperaMs !== undefined && (!Number.isFinite(esperaMs) || esperaMs < 0)) {
    console.error(`smoke: --espera debe ser un número de milisegundos >= 0 (recibido: ${esperaCrudo})`);
    process.exit(2);
  }
  return {
    argv: argv.filter((token) => !token.startsWith("--timeout=") && !token.startsWith("--espera=")),
    timeoutMs,
    esperaMs,
  };
}

/**
 * Estado de la fila en la hoja para un resultado (camino feliz o variante).
 *
 * Una variante que declara `hoja: "no"` se comprueba al revés: se exige que NO
 * haya rastro de su teléfono.
 *
 * Cuando la fila de prueba aparece, se OCULTA en ese mismo momento (con el
 * `sheetId` real de su pestaña) para no dejarla a la vista de la clínica. El
 * resultado del ocultado viaja en `hoja.ocultado` y sólo se usa como nota: un
 * ocultado fallido no cambia el veredicto.
 */
async function estadoDeHoja({ landing, variante, observacion, leadId, telefono, credenciales, ocultador }) {
  // Sin nada que buscar no se lee la hoja; con `lead_id` SIEMPRE se busca, aunque
  // el recorrido fallara después del alta (la fila se escribió igual).
  const sinLectura = motivoSinLecturaDeHoja({ observacion, leadId });
  if (sinLectura) return { estado: "no-verificable", motivo: sinLectura };
  if (variante && String(variante.hoja ?? "si") === "no") {
    return verificarAusenciaFila({ credenciales, hoja: landing.hoja, leadId, telefono });
  }
  const verificada = await verificarFila({ credenciales, hoja: landing.hoja, leadId, telefono });
  if (verificada.estado !== "encontrada" || !ocultador) return verificada;
  return { ...verificada, ocultado: await ocultador(landing.hoja, verificada.fila) };
}

/**
 * La fila del clic de WhatsApp en su pestaña. Sólo se busca cuando el endpoint
 * respondió `recorded:true`; si no, no hay fila que buscar y el rojo ya nombra
 * la causa de la respuesta. La pestaña es la MISMA hoja de la clínica.
 */
async function estadoDeWhatsapp({ landing, observacion, credenciales, marcador }) {
  if (!landing.whatsapp) return null;
  if (observacion?.whatsapp?.fallo) {
    return { estado: "no-verificable", motivo: `el clic no se pudo medir: ${observacion.whatsapp.fallo}` };
  }
  const respuesta = observacion?.whatsapp?.respuesta;
  if (!respuesta) {
    return { estado: "no-verificable", motivo: "no se observó la respuesta de /api/whatsapp-click" };
  }
  if (respuesta.cuerpo?.recorded !== true) {
    return { estado: "no-verificable", motivo: "el endpoint no registró el clic (recorded:false): no hay fila que buscar" };
  }
  return verificarFilaWhatsApp({
    credenciales,
    hoja: { id: landing.hoja.id, tab: WHATSAPP_TAB },
    enviado: observacion?.whatsapp?.enviado,
    ruta: landing.ruta,
    marcador,
  });
}

async function main() {
  const { argv, timeoutMs, esperaMs } = argumentos();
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
  // Marcador único por corrida: la fila de WHATSAPP de ESTE clic se reconoce
  // por el `smoke_run` de su LANDING, no por parecerse a una corrida anterior.
  const marcadorWhatsApp = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const consulta = consultaConMarcador(QUERY_SMOKE, marcadorWhatsApp);
  for (const { landing, base } of seleccion) {
    const variantes = (landing.variantes ?? []).length;
    console.log(
      `  · ${landing.clave}: ${base}${landing.ruta}?${consulta}${variantes > 0 ? ` (+${variantes} variante(s))` : ""}`,
    );
  }

  // Un móvil distinto por cada envío (formato válido, 9 dígitos): identifica la
  // fila de ESTA ejecución y permite exigir «esta variante no escribió fila».
  const telefonos = telefonosDeCorrida(
    seleccion.map(({ landing }) => landing),
    Date.now() % 1_000_000,
  );
  for (const { landing } of seleccion) {
    const entrada = telefonos[landing.clave];
    const deVariantes = Object.values(entrada.variantes);
    console.log(
      `smoke · teléfonos de prueba de ${landing.clave}: ${[entrada.base, ...deVariantes].join(", ")}`,
    );
  }

  // El recorrido corre en ESTE proceso: Playwright es una librería de Node, así
  // que ya no hay un navegador externo al que pasarle un guion.
  let resultados;
  try {
    resultados = await ejecutar({
      seleccion,
      timeoutMs,
      telefonos,
      esperaMs,
      consulta,
      avisar: (linea) => console.log(linea),
    });
  } catch (error) {
    console.error(`smoke: el recorrido no se pudo completar: ${error?.message ?? error}`);
    process.exit(3);
  }

  const credenciales = cargarCredenciales();
  // Ocultar la fila de prueba es una escritura: alcance completo, sólo para
  // esto. Sin credenciales (o sin token) el smoke sigue igual y lo deja dicho.
  const credencialesEscritura = cargarCredenciales(ALCANCE_ESCRITURA);
  let tokenEscritura;
  if (credencialesEscritura) {
    try {
      tokenEscritura = await tokenDeAcceso(credencialesEscritura, ALCANCE_ESCRITURA);
    } catch (error) {
      console.error(`smoke: no se pudo obtener token para ocultar las filas de prueba: ${String(error?.message ?? error)}`);
    }
  }
  // Un único cache de pestaña → gid para toda la corrida: los títulos se leen
  // una vez, no una vez por fila escrita.
  const gids = new Map();
  const ocultador = tokenEscritura
    ? (hoja, fila) => ocultarFila({ token: tokenEscritura, hoja, fila, gids })
    : undefined;
  const evaluados = [];
  for (const { landing, base, variante, observacion, leadId, telefono } of resultados) {
    const hoja = await estadoDeHoja({ landing, variante, observacion, leadId, telefono, credenciales, ocultador });
    const whatsapp = variante ? null : await estadoDeWhatsapp({ landing, observacion, credenciales, marcador: marcadorWhatsApp });
    const opciones = { hoja, local: esBaseLocal(base), telefono, whatsapp };
    evaluados.push({
      landing,
      variante: variante ?? null,
      leadId,
      telefono,
      hoja,
      whatsapp,
      evaluacion: variante
        ? evaluarVariante(landing, variante, observacion, opciones)
        : evaluarLanding(landing, observacion, opciones),
    });
  }

  console.log("\nsmoke · resultado por landing y variante");
  for (const linea of resumir(evaluados)) console.log(linea);

  const verdes = evaluados.filter(({ evaluacion }) => evaluacion.estado === "verde").length;
  const obligatorias = evaluados.filter(({ landing }) => !esOpcional(landing)).length;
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
