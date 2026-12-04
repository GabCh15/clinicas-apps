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
 * - NOMBRE y TELÉFONO se localizan en la CABECERA VIVA de la pestaña, nunca por
 *   posición fija: una columna nueva en medio no borra la columna de al lado.
 * - Se borra con `deleteDimension` sobre el `sheetId` real, de abajo arriba, y
 *   las filas contiguas van en un solo rango.
 * - Sin credenciales no se hace nada: sale con error claro.
 */
import { ALCANCE_ESCRITURA, cargarCredenciales, leerFilasDeHoja, tokenDeAcceso } from "./hoja.mjs";
import { LANDINGS } from "./landings.config.mjs";
import {
  columnasDeCabecera,
  filasDePrueba,
  rangosDescendentes,
  seleccionarHojas,
} from "./limpiar-plan.mjs";

const BASE = "https://sheets.googleapis.com/v4/spreadsheets";

/** `sheetId` real de cada pestaña, por título. */
async function idsDePestanas({ token, id }) {
  const url = `${BASE}/${id}?fields=${encodeURIComponent("sheets.properties(sheetId,title)")}`;
  const respuesta = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
  if (!respuesta.ok) throw new Error(`Sheets respondió HTTP ${respuesta.status} al leer las pestañas`);
  const datos = await respuesta.json();
  const mapa = new Map();
  for (const hoja of datos.sheets ?? []) {
    const propiedades = hoja.properties ?? {};
    if (typeof propiedades.title === "string") mapa.set(propiedades.title, propiedades.sheetId);
  }
  return mapa;
}

async function borrarFilas({ token, id, sheetId, rangos }) {
  const peticiones = rangos.map(({ startIndex, endIndex }) => ({
    deleteDimension: { range: { sheetId, dimension: "ROWS", startIndex, endIndex } },
  }));
  const respuesta = await fetch(`${BASE}/${id}:batchUpdate`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ requests: peticiones }),
  });
  if (!respuesta.ok) {
    const detalle = await respuesta.text().catch(() => "");
    throw new Error(`Sheets respondió HTTP ${respuesta.status} al borrar${detalle ? `: ${detalle.slice(0, 200)}` : ""}`);
  }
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

      await borrarFilas({ token, id: hoja.id, sheetId: ids.get(hoja.tab), rangos: rangosDescendentes(borrar) });
      borradas += borrar.length;
      console.log(`smoke:limpiar · ${etiqueta}: borradas ${borrar.length} fila(s) de prueba`);
    } catch (error) {
      console.error(`smoke:limpiar · ${etiqueta}: ${error?.message ?? error}`);
      fallos += 1;
    }
  }

  console.log(`\nsmoke:limpiar · ${borradas} fila(s) de prueba borradas en ${hojas.length} hoja(s)`);
  if (fallos > 0) {
    console.log(`smoke:limpiar · ${fallos} hoja(s) con error: revisa los mensajes de arriba`);
    return 1;
  }
  return 0;
}

main()
  .then((codigo) => process.exit(codigo))
  .catch((error) => {
    console.error(`smoke:limpiar · ${error?.stack ?? error}`);
    process.exit(1);
  });
