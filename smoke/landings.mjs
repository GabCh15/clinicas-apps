/**
 * Recorrido de las landings sobre Playwright.
 *
 * Un solo navegador y UNA sola pestaña a la vez (`arnes.mjs`).
 * Por cada landing: abre con la query de `QUERY_SMOKE` (`test=1&smoke=1`), recorre sus pasos (rellenar, enviar,
 * esperar el destino declarado) —o el asistente multipaso que declare una
 * variante: avanzar, rellenar, enviar—, comprueba que el botón queda en vuelo
 * sin duplicar el alta y recoge errores y altas. Después recorre CADA variante
 * declarada en `landings.config.mjs`, con su propio resultado esperado.
 * Devuelve datos planos: el veredicto y el resumen los decide `run.mjs`
 * (Node), que además puede leer la hoja.
 */
import { crearArnes } from "./arnes.mjs";
import { pasosDe, QUERY_SMOKE } from "./landings.config.mjs";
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
    whatsapp: null,
  };
  const pasos = variante ? pasosDeVariante(landing, variante) : pasosDe(landing);
  // Una variante de rechazo se queda en el primer paso: el envío inválido no
  // navega, así que no hay segundo paso que recorrer.
  const aRecorrer = variante?.rechazo ? pasos.slice(0, 1) : pasos;

  try {
    const carga = await arnes.abrirLanding(url);
    observacion.status = carga.status;
    // Los `[data-wa]` de la página se miden UNA vez, al abrirla: es la foto que
    // se contrasta con lo que la entrada declara (o con su `whatsapp: null`).
    const botones = await arnes.botonesWhatsApp();
    if (Array.isArray(botones)) observacion.whatsappBotones = botones;

    // El clic de WhatsApp se mide UNA vez por landing, antes del formulario:
    // la landing original es donde vive el botón, y el recorrido del alta
    // navega a otra página. Las variantes no repiten el clic.
    if (!variante && landing.whatsapp) {
      try {
        const { respuesta, enviado } = await arnes.pulsarWhatsApp(landing.whatsapp);
        observacion.whatsapp = { respuesta, enviado };
        const cuerpo = respuesta?.cuerpo ?? {};
        avisar(`  whatsapp: HTTP ${respuesta?.status ?? "?"} · ok ${cuerpo.ok} · recorded ${cuerpo.recorded}`);
      } catch (error) {
        observacion.whatsapp = { fallo: String(error?.message ?? error) };
        avisar(`  whatsapp: fallo — ${observacion.whatsapp.fallo}`);
      }
    }

    for (const [indice, paso] of aRecorrer.entries()) {
      const ultimo = indice === aRecorrer.length - 1;
      const siguientePaso = aRecorrer[indice + 1];
      await arnes.rellenar(paso.formulario, sustituirTelefono(paso.campos, telefono));

      // Paso que sólo avanza (asistente multipaso): no hay POST que medir. El
      // arnés pulsa su botón si lo declara y espera a que el paso siguiente
      // esté visible de verdad antes de seguir.
      if (paso.enviar !== true && !ultimo) {
        observacion.urlFinal = await arnes.avanzar(paso.siguiente, siguientePaso?.formulario);
        avisar(`  paso ${indice + 1}: ${observacion.urlFinal}`);
        continue;
      }

      const envio = await arnes.enviar(paso.formulario, paso.boton);
      if (!variante) {
        const segundo = await arnes.segundoIntento(paso.formulario, paso.boton);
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
        observacion.urlFinal = await arnes.esperarRedirect(paso.espera, { formulario: paso.formulario });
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
    // El POST se observa en la red: cada alta trae su estado y su cuerpo.
    observacion.peticiones = await arnes.peticiones();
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
  esperaMs,
  consulta = QUERY_SMOKE,
  avisar = () => {},
}) {
  const arnes = crearArnes({ timeoutMs, esperaEntreLandingsMs: esperaMs });
  const resultados = [];
  const telefonoDe = (clave, nombreVariante) => {
    const entrada = telefonos?.[clave];
    const valor = nombreVariante ? entrada?.variantes?.[nombreVariante] : entrada?.base;
    return valor ?? telefono ?? "";
  };

  try {
    for (const { landing, base } of seleccion) {
      const url = `${base}${landing.ruta}?${consulta}`;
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
