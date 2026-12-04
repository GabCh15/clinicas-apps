/**
 * Recorrido de las landings dentro de ego-lite.
 *
 * Un solo TaskSpace y UNA sola pestaña para todas las landings (`arnes.mjs`).
 * Por cada landing: abre con `?test=1`, rellena cada paso, envía, comprueba que
 * el botón queda en vuelo sin duplicar el alta, espera el destino declarado y
 * recoge errores y altas. Después recorre CADA variante declarada en
 * `landings.config.mjs`, con su propio resultado esperado. Devuelve datos
 * planos: el veredicto y el resumen los decide `run.mjs` (Node), que además
 * puede leer la hoja.
 */
import { crearArnes } from "./arnes.mjs";
import { pasosDe } from "./landings.config.mjs";
import { pasosDeVariante, sustituirTelefono } from "./plan.mjs";

/**
 * Recorre una landing (camino feliz) o una de sus variantes.
 *
 * El doble envío sólo se mide en el camino feliz: es una propiedad del
 * formulario, no de cada variante, y repetirlo en todas multiplicaría los
 * clics sin añadir información.
 */
async function recorrer(landing, { base, url, variante, telefono }, arnes, avisar) {
  const observacion = {
    status: 0,
    urlFinal: "",
    errores: [],
    excepciones: [],
    peticiones: [],
    pixelEventos: [],
    envio: null,
    error: null,
  };
  const pasos = variante ? pasosDeVariante(landing, variante) : pasosDe(landing);
  // Una variante de rechazo se queda en el primer paso: el envío inválido no
  // navega, así que no hay segundo paso que recorrer.
  const aRecorrer = variante?.rechazo ? pasos.slice(0, 1) : pasos;

  try {
    const carga = await arnes.abrirLanding(url);
    observacion.status = carga.status;

    for (const [indice, paso] of aRecorrer.entries()) {
      await arnes.rellenar(paso.formulario, sustituirTelefono(paso.campos, telefono));
      const envio = await arnes.enviar(paso.formulario);
      if (!variante) {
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
      }

      const ultimo = indice === aRecorrer.length - 1;
      if (variante?.rechazo && ultimo) {
        // La respuesta se retiene hasta `soltar()`: el mensaje de rechazo no
        // aparece hasta que la página recibe el 400.
        await arnes.soltar();
        await arnes.pausa(600);
        const mensaje = await arnes.mensajeError(variante.rechazo.selector);
        observacion.error = { selector: variante.rechazo.selector, ...(mensaje ?? {}) };
        observacion.urlFinal = await arnes.urlActual();
      } else if (ultimo && variante && (paso.espera === null || paso.espera === undefined)) {
        // La variante no exige destino: se suelta la respuesta, se deja navegar
        // (si navega) y se lee dónde acabó y qué disparó.
        await arnes.soltar();
        await arnes.pausa(1_500);
        observacion.urlFinal = await arnes.urlActual();
      } else {
        observacion.urlFinal = await arnes.esperarRedirect(paso.espera);
      }
      avisar(`  paso ${indice + 1}: ${observacion.urlFinal}`);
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
  return {
    landing,
    base,
    variante: variante ?? null,
    observacion,
    leadId: primeraAlta?.cuerpo?.lead_id ?? null,
    telefono,
  };
}

export async function ejecutar({
  seleccion,
  telefonos,
  telefono,
  timeoutMs = 30_000,
  taskSpace,
  listTaskSpaces,
  avisar = () => {},
}) {
  const arnes = crearArnes({ taskSpace, listTaskSpaces, timeoutMs });
  const resultados = [];
  const telefonoDe = (clave, nombreVariante) => {
    const entrada = telefonos?.[clave];
    const valor = nombreVariante ? entrada?.variantes?.[nombreVariante] : entrada?.base;
    return valor ?? telefono ?? "";
  };

  try {
    for (const { landing, base } of seleccion) {
      const url = `${base}${landing.ruta}?test=1`;
      avisar(`→ ${landing.clave}: ${url}`);
      resultados.push(await recorrer(landing, { base, url, telefono: telefonoDe(landing.clave) }, arnes, avisar));

      for (const variante of landing.variantes ?? []) {
        avisar(`  variante «${variante.nombre}»`);
        resultados.push(
          await recorrer(
            landing,
            { base, url, variante, telefono: telefonoDe(landing.clave, variante.nombre) },
            arnes,
            avisar,
          ),
        );
      }
    }
  } finally {
    await arnes.cerrar();
  }

  return resultados;
}
