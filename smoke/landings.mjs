/**
 * Recorrido de las landings dentro de ego-lite.
 *
 * Un solo TaskSpace y UNA sola pestaña para todas las landings (`arnes.mjs`).
 * Por cada landing: abre con `?test=1`, rellena cada paso, envía, comprueba que
 * el botón queda en vuelo sin duplicar el alta, espera el destino declarado y
 * recoge errores y altas. Devuelve datos planos: el veredicto y el resumen los
 * decide `run.mjs` (Node), que además puede leer la hoja.
 */
import { crearArnes } from "./arnes.mjs";
import { pasosDe } from "./landings.config.mjs";
import { sustituirTelefono } from "./plan.mjs";

export async function ejecutar({ seleccion, timeoutMs = 30_000, telefono, taskSpace, listTaskSpaces, avisar = () => {} }) {
  const arnes = crearArnes({ taskSpace, listTaskSpaces, timeoutMs });
  const resultados = [];

  try {
    for (const { landing, base } of seleccion) {
      const url = `${base}${landing.ruta}?test=1`;
      avisar(`→ ${landing.clave}: ${url}`);
      const observacion = {
        status: 0,
        urlFinal: "",
        errores: [],
        excepciones: [],
        peticiones: [],
        pixelEventos: [],
        envio: null,
      };

      try {
        const carga = await arnes.abrirLanding(url);
        observacion.status = carga.status;

        for (const paso of pasosDe(landing)) {
          await arnes.rellenar(paso.formulario, sustituirTelefono(paso.campos, telefono));
          const envio = await arnes.enviar(paso.formulario);
          const segundo = await arnes.segundoIntento(paso.formulario);
          if (!observacion.envio) {
            observacion.envio = {
              boton: envio.boton,
              altasAntes: envio.altas,
              altasDespues: segundo.altas,
            };
          } else if (segundo.altas !== envio.altas) {
            // Un paso posterior también duplicó: se refleja en el mismo veredicto.
            observacion.envio.altasDespues = observacion.envio.altasAntes + 1;
          }
          observacion.urlFinal = await arnes.esperarRedirect(paso.espera);
          avisar(`  paso ${pasosDe(landing).indexOf(paso) + 1}: ${observacion.urlFinal}`);
        }
      } catch (error) {
        observacion.fallo = String(error?.message ?? error);
        avisar(`  fallo: ${observacion.fallo}`);
      }

      try {
        const { consola, excepciones } = arnes.capturarErrores();
        observacion.errores = consola;
        observacion.excepciones = excepciones;
        observacion.peticiones = arnes.peticiones();
        // El píxel se lee en la página final: es donde se emite (o no) el
        // evento del lead. Se lee aparte porque la marca vive por documento.
        observacion.pixelEventos = await arnes.eventosPixel();
      } catch {
        // Si la pestaña quedó bloqueada, se conserva el fallo ya anotado.
      }

      const primeraAlta = observacion.peticiones.find((peticion) => typeof peticion.cuerpo?.lead_id === "string");
      resultados.push({
        landing,
        base,
        observacion,
        leadId: primeraAlta?.cuerpo?.lead_id ?? null,
        telefono,
      });
    }
  } finally {
    await arnes.cerrar();
  }

  return resultados;
}
