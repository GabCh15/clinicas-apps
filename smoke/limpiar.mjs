#!/usr/bin/env node
/**
 * `npm run smoke:limpiar` — borra las filas de prueba que dejó una corrida.
 *
 *   npm run smoke:limpiar                      # todas las hojas declaradas
 *   npm run smoke:limpiar -- kp-dental         # una clínica
 *   npm run smoke:limpiar -- --telefono=600111222
 *
 * Reglas de seguridad (todas obligatorias):
 * - Sólo se borra una fila si su NOMBRE empieza por `SMOKE` **y** su teléfono
 *   coincide con el pedido. Si falla una de las dos, no se toca y se dice por qué.
 * - Esas dos condiciones se vuelven a comprobar JUSTO ANTES de cada borrado,
 *   releyendo esa fila por su número: entre la lectura y el borrado la hoja pudo
 *   cambiar y el número apuntar a otra fila. Si ya no coincide, no se borra.
 *   Si la fila ya no existe (la borraron a mano), se informa y se sigue.
 * - NOMBRE y TELÉFONO se localizan en la CABECERA VIVA de la pestaña, nunca por
 *   posición fija: una columna nueva en medio no borra la columna de al lado.
 * - Se borra con `deleteDimension` sobre el `sheetId` real, una fila cada vez y
 *   de abajo arriba: un borrado no invalida los números que faltan.
 * - Sin credenciales no se hace nada: sale con error claro.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ALCANCE_ESCRITURA, cargarCredenciales, leerFilasDeHoja, tokenDeAcceso } from "./hoja.mjs";
import { LANDINGS } from "./landings.config.mjs";
import {
  borrarFilasVerificadas,
  columnasDeCabecera,
  columnasDeCabeceraWhatsApp,
  comprobarFilaWhatsAppSigueIgual,
  pedirConEspera,
  filasDePrueba,
  filasDePruebaWhatsApp,
  rangosDescendentes,
  seleccionarHojas,
} from "./limpiar-plan.mjs";

const BASE = "https://sheets.googleapis.com/v4/spreadsheets";


/** `sheetId` real de cada pestaña, por título. */
async function idsDePestanas({ token, id }) {
  const url = `${BASE}/${id}?fields=${encodeURIComponent("sheets.properties(sheetId,title)")}`;
  const respuesta = await pedirConEspera(url, { headers: { authorization: `Bearer ${token}` } });
  if (!respuesta.ok) throw new Error(`Sheets respondió HTTP ${respuesta.status} al leer las pestañas`);
  const datos = await respuesta.json();
  const mapa = new Map();
  for (const hoja of datos.sheets ?? []) {
    const propiedades = hoja.properties ?? {};
    if (typeof propiedades.title === "string") mapa.set(propiedades.title, propiedades.sheetId);
  }
  return mapa;
}

/**
 * Relee UNA fila por su número, justo antes de borrarla.
 *
 * Devuelve sus celdas o `null` si la fila ya no existe: si alguien la borró a
 * mano, la hoja es más corta y la API responde sin valores. Eso no es un error.
 */
async function leerFilaPorNumero({ token, id, tab, numeroFila }) {
  const rango = encodeURIComponent(`'${tab}'!A${numeroFila}:AZ${numeroFila}`);
  const url = `${BASE}/${id}/values/${rango}?majorDimension=ROWS`;
  const respuesta = await pedirConEspera(url, { headers: { authorization: `Bearer ${token}` } });
  if (!respuesta.ok) {
    throw new Error(`Sheets respondió HTTP ${respuesta.status} al releer la fila ${numeroFila} de «${tab}»`);
  }
  const datos = await respuesta.json();
  const fila = Array.isArray(datos.values) ? datos.values[0] : undefined;
  if (!Array.isArray(fila) || fila.length === 0) return null;
  return fila;
}

/** Borra UNA fila (índice 0-based, sin contar la cabecera) con `deleteDimension`. */
async function borrarRangoDeFila({ token, id, sheetId, numeroFila }) {
  const [rango] = rangosDescendentes([{ numeroFila }]);
  const peticiones = [{ deleteDimension: { range: { sheetId, dimension: "ROWS", ...rango } } }];
  const respuesta = await pedirConEspera(`${BASE}/${id}:batchUpdate`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ requests: peticiones }),
  });
  if (!respuesta.ok) {
    const detalle = await respuesta.text().catch(() => "");
    throw new Error(`Sheets respondió HTTP ${respuesta.status} al borrar${detalle ? `: ${detalle.slice(0, 200)}` : ""}`);
  }
}

/**
 * Pestañas `WHATSAPP` de los mismos libros seleccionados.
 *
 * Sólo se borra una fila si su `LANDING` contiene `test=1` (la query con la que
 * visita el smoke), y se vuelve a comprobar justo antes de cada borrado con
 * `comprobarFilaWhatsAppSigueIgual`. Si la pestaña no existe, no es un error:
 * no hay nada que limpiar y se dice.
 */
async function limpiarFilasWhatsApp({ token, hojas, idsPorLibro }) {
  let borradas = 0;
  let fallos = 0;
  const libros = [];
  const vistos = new Set();
  for (const hoja of hojas) {
    if (vistos.has(hoja.id)) continue;
    vistos.add(hoja.id);
    libros.push({ id: hoja.id, tab: "WHATSAPP", clave: hoja.clave });
  }
  if (libros.length === 0) return { borradas, fallos };

  console.log(`smoke:limpiar · pestañas WHATSAPP: ${libros.length} libro(s)`);
  for (const hoja of libros) {
    const etiqueta = `«WHATSAPP» (${hoja.clave})`;
    try {
      if (!idsPorLibro.has(hoja.id)) idsPorLibro.set(hoja.id, await idsDePestanas({ token, id: hoja.id }));
      const ids = idsPorLibro.get(hoja.id);
      if (!ids.has(hoja.tab)) {
        console.log(`smoke:limpiar · ${etiqueta}: la pestaña no existe en ese libro — nada que borrar`);
        continue;
      }

      const filas = await leerFilasDeHoja({ token, hoja });
      if (filas.length === 0) {
        console.log(`smoke:limpiar · ${etiqueta}: la pestaña está vacía — nada que borrar`);
        continue;
      }
      const { columnas, faltan, celdas } = columnasDeCabeceraWhatsApp(filas[0]);
      if (faltan.length > 0) {
        console.error(
          `smoke:limpiar · ${etiqueta}: la cabecera no tiene ${faltan.join(" ni ")} (leída: ${celdas.join(" | ") || "(vacía)"}) — no se toca nada`,
        );
        fallos += 1;
        continue;
      }

      const { borrar } = filasDePruebaWhatsApp(filas, { columnas });
      if (borrar.length === 0) {
        console.log(`smoke:limpiar · ${etiqueta}: no hay filas con LANDING test=1 — nada que borrar`);
        continue;
      }
      for (const fila of borrar) {
        console.log(
          `smoke:limpiar · ${etiqueta}: fila ${fila.numeroFila} · ${fila.landing} · ${fila.boton || "(sin boton)"} · ${fila.seccion || "(sin seccion)"}`,
        );
      }

      const resultado = await borrarFilasVerificadas({
        filas: borrar,
        columnas,
        comprobar: comprobarFilaWhatsAppSigueIgual,
        leerFila: (numeroFila) => leerFilaPorNumero({ token, id: hoja.id, tab: hoja.tab, numeroFila }),
        borrarRango: (numeroFila) => borrarRangoDeFila({ token, id: hoja.id, sheetId: ids.get(hoja.tab), numeroFila }),
        log: (linea) => console.log(`smoke:limpiar · ${etiqueta}: ${linea}`),
      });
      borradas += resultado.borradas;
      fallos += resultado.fallos;
      if (resultado.borradas === 0) {
        console.log(
          `smoke:limpiar · ${etiqueta}: ninguna de las ${borrar.length} fila(s) candidatas se pudo borrar — no se ha tocado nada`,
        );
      } else if (resultado.saltadas > 0) {
        console.log(
          `smoke:limpiar · ${etiqueta}: borradas ${resultado.borradas} de ${borrar.length} fila(s) candidatas (${resultado.saltadas} ya no coincidían)`,
        );
      } else {
        console.log(`smoke:limpiar · ${etiqueta}: borradas ${resultado.borradas} fila(s) de prueba`);
      }
    } catch (error) {
      console.error(`smoke:limpiar · ${etiqueta}: ${error?.message ?? error}`);
      fallos += 1;
    }
  }
  return { borradas, fallos };
}

async function main() {
  const { hojas, telefono, errores } = seleccionarHojas(LANDINGS, process.argv.slice(2));
  if (errores.length > 0) {
    for (const error of errores) console.error(`smoke:limpiar · ${error}`);
    return 2;
  }
  if (hojas.length === 0) {
    console.error("smoke:limpiar · no hay ninguna hoja que limpiar");
    return 2;
  }

  const credenciales = cargarCredenciales(ALCANCE_ESCRITURA);
  if (!credenciales) {
    console.error("smoke:limpiar · no hay credenciales de Google (GOOGLE_SA_JSON ni en el entorno ni en .env).");
    console.error("smoke:limpiar · sin credenciales no se puede leer la cabecera ni borrar: no se ha tocado nada.");
    return 3;
  }

  let token;
  try {
    token = await tokenDeAcceso(credenciales, ALCANCE_ESCRITURA);
  } catch (error) {
    console.error(`smoke:limpiar · ${error?.message ?? error}`);
    return 3;
  }

  const criterio = telefono
    ? `NOMBRE empieza por SMOKE y teléfono = ${telefono}`
    : "NOMBRE empieza por SMOKE y teléfono con al menos 6 dígitos (cualquier corrida)";
  console.log(`smoke:limpiar · criterio: ${criterio}`);
  console.log(`smoke:limpiar · ${hojas.length} hoja(s) declarada(s)`);

  const idsPorLibro = new Map();
  let fallos = 0;
  let borradas = 0;

  for (const hoja of hojas) {
    const etiqueta = `«${hoja.tab}» (${hoja.clave})`;
    try {
      if (!idsPorLibro.has(hoja.id)) idsPorLibro.set(hoja.id, await idsDePestanas({ token, id: hoja.id }));
      const ids = idsPorLibro.get(hoja.id);
      if (!ids.has(hoja.tab)) {
        console.error(`smoke:limpiar · ${etiqueta}: la pestaña no existe en ese libro`);
        fallos += 1;
        continue;
      }

      const filas = await leerFilasDeHoja({ token, hoja });
      if (filas.length === 0) {
        console.log(`smoke:limpiar · ${etiqueta}: la pestaña está vacía — nada que borrar`);
        continue;
      }
      const { columnas, faltan, celdas } = columnasDeCabecera(filas[0]);
      if (faltan.length > 0) {
        console.error(
          `smoke:limpiar · ${etiqueta}: la cabecera no tiene ${faltan.join(" ni ")} (leída: ${celdas.join(" | ") || "(vacía)"}) — no se toca nada`,
        );
        fallos += 1;
        continue;
      }

      const { borrar, ignoradas } = filasDePrueba(filas, { columnas, telefono });
      if (borrar.length === 0 && ignoradas.length === 0) {
        console.log(`smoke:limpiar · ${etiqueta}: no hay filas de prueba — nada que borrar`);
        continue;
      }
      for (const fila of borrar) {
        console.log(
          `smoke:limpiar · ${etiqueta}: fila ${fila.numeroFila} · ${fila.nombre || "(sin nombre)"} · ${fila.telefono || "(sin teléfono)"} · ${fila.fecha || "(sin fecha)"}`,
        );
      }
      for (const fila of ignoradas) {
        console.log(`smoke:limpiar · ${etiqueta}: fila ${fila.numeroFila} NO se borra — ${fila.motivo}`);
      }
      if (borrar.length === 0) {
        console.log(`smoke:limpiar · ${etiqueta}: ninguna fila cumple las dos condiciones — nada que borrar`);
        continue;
      }

      const resultado = await borrarFilasVerificadas({
        filas: borrar,
        columnas,
        leerFila: (numeroFila) => leerFilaPorNumero({ token, id: hoja.id, tab: hoja.tab, numeroFila }),
        borrarRango: (numeroFila) => borrarRangoDeFila({ token, id: hoja.id, sheetId: ids.get(hoja.tab), numeroFila }),
        log: (linea) => console.log(`smoke:limpiar · ${etiqueta}: ${linea}`),
      });
      borradas += resultado.borradas;
      fallos += resultado.fallos;
      if (resultado.borradas === 0) {
        console.log(`smoke:limpiar · ${etiqueta}: ninguna de las ${borrar.length} fila(s) candidatas se pudo borrar — no se ha tocado nada`);
      } else if (resultado.saltadas > 0) {
        console.log(
          `smoke:limpiar · ${etiqueta}: borradas ${resultado.borradas} de ${borrar.length} fila(s) candidatas (${resultado.saltadas} ya no coincidían)`,
        );
      } else {
        console.log(`smoke:limpiar · ${etiqueta}: borradas ${resultado.borradas} fila(s) de prueba`);
      }
    } catch (error) {
      console.error(`smoke:limpiar · ${etiqueta}: ${error?.message ?? error}`);
      fallos += 1;
    }
  }

  const whatsapp = await limpiarFilasWhatsApp({ token, hojas, idsPorLibro });
  borradas += whatsapp.borradas;
  fallos += whatsapp.fallos;

  console.log(`\nsmoke:limpiar · ${borradas} fila(s) de prueba borradas en ${hojas.length} hoja(s)`);
  if (fallos > 0) {
    console.log(`smoke:limpiar · ${fallos} hoja(s) con error: revisa los mensajes de arriba`);
    return 1;
  }
  return 0;
}

const ejecutadoDirectamente =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (ejecutadoDirectamente) {
  main()
    .then((codigo) => process.exit(codigo))
    .catch((error) => {
      console.error(`smoke:limpiar · ${error?.stack ?? error}`);
      process.exit(1);
    });
}
