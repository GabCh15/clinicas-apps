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
 * - Esas dos condiciones se vuelven a comprobar justo antes de cada borrado: se
 *   relee la fila por su número, todas las candidatas de la pestaña en UNA
 *   petición (`values:batchGet`). Entre la lectura y el borrado la hoja pudo
 *   cambiar y el número apuntar a otra fila; si ya no coincide, no se borra.
 *   Si la fila ya no existe (la borraron a mano), se informa y se sigue.
 * - NOMBRE y TELÉFONO se localizan en la CABECERA VIVA de la pestaña, nunca por
 *   posición fija: una columna nueva en medio no borra la columna de al lado.
 * - Se borra con `deleteDimension` sobre el `sheetId` real, una fila cada vez y
 *   de abajo arriba: un borrado no invalida los números que faltan.
 * - Sin credenciales no se hace nada: sale con error claro.
 *
 * Cuota de Google (por qué está escrito así):
 * - La cuota son PETICIONES por minuto y usuario (la cuenta de servicio es un
 *   solo usuario), no celdas. Leer una ventana acotada no ahorra cuota; juntar
 *   rangos en un `batchGet` sí. Por eso, de cada libro se leen la cabecera y la
 *   ventana de todas sus pestañas en UNA petición, y las relecturas de todas las
 *   candidatas van en otra.
 * - Entre hoja y hoja, y entre borrado y borrado, hay RITMO (`crearRitmo`): el
 *   pico es lo que cruzaba el límite cuando este paso corre justo después del
 *   smoke completo. Si aparece un 429, el ritmo se espacia más (backoff
 *   exponencial acotado).
 * - Un 429 persistente NO es un fallo del despliegue: la limpieza termina con
 *   aviso explícito (`incompleta por cuota: N filas sin borrar`) y código 0. Un
 *   500, un permiso o una cabecera inválida siguen fallando como siempre.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ALCANCE_ESCRITURA,
  cargarCredenciales,
  errorDeRespuesta,
  leerFilasEnBloque,
  leerRangosEnBloque,
  metadatosDePestanas,
  tokenDeAcceso,
} from "./hoja.mjs";
import { LANDINGS } from "./landings.config.mjs";
import {
  borrarFilasVerificadas,
  columnasDeCabecera,
  columnasDeCabeceraWhatsApp,
  comprobarFilaWhatsAppSigueIgual,
  crearRitmo,
  esCuotaAgotada,
  filasDePrueba,
  filasDePruebaWhatsApp,
  pedirConEspera,
  rangosDescendentes,
  seleccionarHojas,
} from "./limpiar-plan.mjs";

const BASE = "https://sheets.googleapis.com/v4/spreadsheets";
const TAB_WHATSAPP = "WHATSAPP";

/** Consola del proceso, con la misma forma que la que se inyecta en las pruebas. */
function consolaDelProceso() {
  return {
    log: (linea) => console.log(linea),
    error: (linea) => console.error(linea),
  };
}

function mensajeDe(error) {
  return error?.message ?? String(error);
}

/** Letra de una columna 0-based (`0` → A, `27` → AB). */
function letraDeColumna(indice) {
  let numero = Number(indice) + 1;
  let letra = "";
  while (numero > 0) {
    const resto = (numero - 1) % 26;
    letra = String.fromCharCode(65 + resto) + letra;
    numero = Math.floor((numero - 1) / 26);
  }
  return letra;
}

/**
 * Libros a limpiar y pestañas de cada uno.
 *
 * Las pestañas declaradas (`LEADS`) se agrupan por libro —las dos sedes de KP
 * comparten libro y pestaña— y a cada libro se le añade su `WHATSAPP`. Se
 * agrupa para poder gastar UNA lectura por libro en vez de una por pestaña.
 */
function librosConPestanas(hojas) {
  const libros = new Map();
  for (const hoja of hojas) {
    if (!libros.has(hoja.id)) libros.set(hoja.id, { id: hoja.id, clave: hoja.clave, leads: [] });
    const libro = libros.get(hoja.id);
    if (!libro.leads.some((pestana) => pestana.tab === hoja.tab)) {
      libro.leads.push({ tab: hoja.tab, clave: hoja.clave });
    }
  }
  return [...libros.values()];
}

/** Borra UNA fila (índice 0-based, sin contar la cabecera) con `deleteDimension`. */
async function borrarRangoDeFila({ token, id, sheetId, numeroFila, red }) {
  const [rango] = rangosDescendentes([{ numeroFila }]);
  const peticiones = [{ deleteDimension: { range: { sheetId, dimension: "ROWS", ...rango } } }];
  const respuesta = await pedirConEspera(
    `${BASE}/${id}:batchUpdate`,
    {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ requests: peticiones }),
    },
    red,
  );
  if (!respuesta.ok) {
    const detalle = await respuesta.text().catch(() => "");
    const error = errorDeRespuesta(respuesta, "al borrar");
    if (detalle) error.message = `${error.message}: ${detalle.slice(0, 200)}`;
    throw error;
  }
}

/**
 * Cabecera y filas con contenido de un libro, en UNA petición.
 *
 * De cada pestaña se piden dos rangos ACOTADOS: la cabecera (una fila) y las
 * filas de datos (de la 2 al alto de la rejilla). Los dos viajan en el mismo
 * `values:batchGet`, así que un libro con `LEADS` y `WHATSAPP` cuesta una
 * lectura, no cuatro.
 *
 * El final del rango de datos es el alto de la REJILLA, no la última fila con
 * contenido: Google recorta las filas vacías del final, así que la respuesta es
 * exactamente lo que hay. Anclar la ventana a la última fila con contenido
 * exigiría una petición de sonda aparte —o mirar una fila de menos cuando la
 * hoja es más corta que la ventana—, y la cuota se cuenta en peticiones: se pide
 * de más en celdas (barato) y de menos en peticiones (lo que importa).
 */
async function leerPestanasDelLibro({ token, libro, pestanas, meta, red }) {
  const rangos = [];
  for (const pestana of pestanas) {
    const { alto, ancho } = meta.get(pestana.tab) ?? {};
    const ultima = ancho ? letraDeColumna(ancho - 1) : "AZ";
    const altoRejilla = Number.isFinite(alto) && alto >= 2 ? alto : null;
    pestana.ultima = ultima;
    rangos.push(`'${pestana.tab}'!A1:${ultima}1`);
    rangos.push(altoRejilla ? `'${pestana.tab}'!A2:${ultima}${altoRejilla}` : `'${pestana.tab}'!A2:${ultima}`);
  }
  const bloques = await leerRangosEnBloque({ token, id: libro.id, rangos, red });
  pestanas.forEach((pestana, indice) => {
    pestana.cabecera = bloques[indice * 2]?.[0] ?? [];
    pestana.ventana = bloques[indice * 2 + 1] ?? [];
  });
}

/**
 * Limpia las pestañas de UN libro con, como mucho, dos lecturas: una para las
 * cabeceras y las ventanas, otra para releer todas las candidatas antes de
 * borrar. Los borrados son escrituras (`deleteDimension`), una por fila.
 *
 * Devuelve `{ borradas, fallos, pendientes, cuota }`. Un 429 se propaga como
 * `CuotaAgotadaError` sólo cuando no se puede seguir; las filas que quedaron sin
 * borrar se cuentan en `pendientes` para poder decirlo con un número.
 */
async function limpiarLibro({ token, libro, telefono, red, salida }) {
  const estado = { borradas: 0, fallos: 0, pendientes: 0, cuota: false };

  const meta = await metadatosDePestanas({ token, id: libro.id, red });

  const pestanas = [];
  for (const leads of libro.leads) {
    if (meta.has(leads.tab)) pestanas.push({ ...leads, tipo: "leads" });
    else {
      salida.error(`smoke:limpiar · «${leads.tab}» (${leads.clave}): la pestaña no existe en ese libro`);
      estado.fallos += 1;
    }
  }
  if (meta.has(TAB_WHATSAPP)) pestanas.push({ tab: TAB_WHATSAPP, clave: libro.clave, tipo: "whatsapp" });
  else salida.log(`smoke:limpiar · «${TAB_WHATSAPP}» (${libro.clave}): la pestaña no existe en ese libro — nada que borrar`);
  if (pestanas.length === 0) return estado;

  await leerPestanasDelLibro({ token, libro, pestanas, meta, red });

  /** Candidatas de cada pestaña, ya planificadas; se borran de abajo arriba. */
  const planes = [];
  for (const pestana of pestanas) {
    const etiqueta = `«${pestana.tab}» (${pestana.clave})`;
    const esWhatsApp = pestana.tipo === "whatsapp";
    // Una pestaña sin cabecera está vacía: no es un error, no hay nada que hacer.
    if (pestana.cabecera.length === 0) {
      salida.log(`smoke:limpiar · ${etiqueta}: la pestaña está vacía — nada que borrar`);
      continue;
    }
    const { columnas, faltan, celdas } = esWhatsApp
      ? columnasDeCabeceraWhatsApp(pestana.cabecera)
      : columnasDeCabecera(pestana.cabecera);
    if (faltan.length > 0) {
      salida.error(
        `smoke:limpiar · ${etiqueta}: la cabecera no tiene ${faltan.join(" ni ")} (leída: ${celdas.join(" | ") || "(vacía)"}) — no se toca nada`,
      );
      estado.fallos += 1;
      continue;
    }

    const filas = [[], ...pestana.ventana];
    const filaInicial = 1;
    const plan = esWhatsApp
      ? { ...filasDePruebaWhatsApp(filas, { columnas, filaInicial }), ignoradas: [] }
      : filasDePrueba(filas, { columnas, telefono, filaInicial });

    if (pestana.ventana.length === 0) {
      const nada = esWhatsApp
        ? "no hay filas con LANDING test=1 — nada que borrar"
        : "no hay filas de prueba — nada que borrar";
      salida.log(`smoke:limpiar · ${etiqueta}: ${nada}`);
      continue;
    }
    for (const fila of plan.borrar) {
      salida.log(
        esWhatsApp
          ? `smoke:limpiar · ${etiqueta}: fila ${fila.numeroFila} · ${fila.landing} · ${fila.boton || "(sin boton)"} · ${fila.seccion || "(sin seccion)"}`
          : `smoke:limpiar · ${etiqueta}: fila ${fila.numeroFila} · ${fila.nombre || "(sin nombre)"} · ${fila.telefono || "(sin teléfono)"} · ${fila.fecha || "(sin fecha)"}`,
      );
    }
    for (const fila of plan.ignoradas ?? []) {
      salida.log(`smoke:limpiar · ${etiqueta}: fila ${fila.numeroFila} NO se borra — ${fila.motivo}`);
    }
    if (plan.borrar.length === 0) {
      const nada = esWhatsApp
        ? "no hay filas con LANDING test=1 — nada que borrar"
        : plan.ignoradas.length > 0
          ? "ninguna fila cumple las dos condiciones — nada que borrar"
          : "no hay filas de prueba — nada que borrar";
      salida.log(`smoke:limpiar · ${etiqueta}: ${nada}`);
      continue;
    }
    planes.push({ pestana, etiqueta, columnas, ...plan });
  }

  /** Filas candidatas que quedan por borrar desde `desde` (incluido). */
  const pendientesDesde = (desde) => planes.slice(desde).reduce((total, plan) => total + plan.borrar.length, 0);

  // Relectura en BLOQUE: una petición para TODAS las candidatas del libro, con
  // los rangos de sus pestañas juntos. Se verifica cada una y luego se borra.
  let releidas;
  try {
    releidas = await leerFilasEnBloque({
      token,
      id: libro.id,
      peticiones: planes.map((plan) => ({
        tab: plan.pestana.tab,
        filas: plan.borrar.map((fila) => fila.numeroFila),
        ancho: meta.get(plan.pestana.tab)?.ancho ?? null,
      })),
      red,
    });
  } catch (error) {
    if (!esCuotaAgotada(error)) {
      for (const plan of planes) salida.error(`smoke:limpiar · ${plan.etiqueta}: ${mensajeDe(error)}`);
      estado.fallos += 1;
      return estado;
    }
    estado.cuota = true;
    estado.pendientes += pendientesDesde(0);
    salida.log(`smoke:limpiar · libro ${libro.id}: sin cuota para releer antes de borrar (${mensajeDe(error)})`);
    return estado;
  }

  for (let indice = 0; indice < planes.length; indice += 1) {
    const plan = planes[indice];
    const sheetId = meta.get(plan.pestana.tab)?.sheetId;

    const resultado = await borrarFilasVerificadas({
      filas: plan.borrar,
      columnas: plan.columnas,
      comprobar: plan.pestana.tipo === "whatsapp" ? comprobarFilaWhatsAppSigueIgual : undefined,
      leerFila: async (numeroFila) => {
        const clave = `${plan.pestana.tab}:${numeroFila}`;
        return releidas.has(clave) ? releidas.get(clave) : null;
      },
      borrarRango: (numeroFila) => borrarRangoDeFila({ token, id: libro.id, sheetId, numeroFila, red }),
      log: (linea) => salida.log(`smoke:limpiar · ${plan.etiqueta}: ${linea}`),
    });

    estado.borradas += resultado.borradas;
    estado.fallos += resultado.fallos;
    if (resultado.cuota) {
      estado.cuota = true;
      estado.pendientes += resultado.pendientes + pendientesDesde(indice + 1);
      salida.log(`smoke:limpiar · ${plan.etiqueta}: sin cuota para borrar (se para la limpieza)`);
      return estado;
    }
    if (resultado.borradas === 0) {
      salida.log(
        `smoke:limpiar · ${plan.etiqueta}: ninguna de las ${plan.borrar.length} fila(s) candidatas se pudo borrar — no se ha tocado nada`,
      );
    } else if (resultado.saltadas > 0) {
      salida.log(
        `smoke:limpiar · ${plan.etiqueta}: borradas ${resultado.borradas} de ${plan.borrar.length} fila(s) candidatas (${resultado.saltadas} ya no coincidían)`,
      );
    } else {
      salida.log(`smoke:limpiar · ${plan.etiqueta}: borradas ${resultado.borradas} fila(s) de prueba`);
    }
  }

  return estado;
}

/**
 * Punto de entrada. `red` lleva `fetchFn`, `ritmo` e intentos/esperas de las
 * peticiones (se inyecta en las pruebas para doblar la red y no esperar de
 * verdad); `salida` recoge las líneas en vez de imprimirlas.
 */
export async function main({
  argv = process.argv.slice(2),
  red = {},
  credenciales: credencialesDadas,
  salida = consolaDelProceso(),
} = {}) {
  const peticion = { fetchFn: fetch, ritmo: crearRitmo(), ...red };

  const { hojas, telefono, errores } = seleccionarHojas(LANDINGS, argv);
  if (errores.length > 0) {
    for (const error of errores) salida.error(`smoke:limpiar · ${error}`);
    return 2;
  }
  if (hojas.length === 0) {
    salida.error("smoke:limpiar · no hay ninguna hoja que limpiar");
    return 2;
  }

  const credenciales = credencialesDadas ?? cargarCredenciales(ALCANCE_ESCRITURA);
  if (!credenciales) {
    salida.error("smoke:limpiar · no hay credenciales de Google (GOOGLE_SA_JSON ni en el entorno ni en .env).");
    salida.error("smoke:limpiar · sin credenciales no se puede leer la cabecera ni borrar: no se ha tocado nada.");
    return 3;
  }

  let token;
  try {
    token = await tokenDeAcceso(credenciales, ALCANCE_ESCRITURA, peticion.fetchFn);
  } catch (error) {
    salida.error(`smoke:limpiar · ${mensajeDe(error)}`);
    return 3;
  }

  const criterio = telefono
    ? `NOMBRE empieza por SMOKE y teléfono = ${telefono}`
    : "NOMBRE empieza por SMOKE y teléfono con al menos 6 dígitos (cualquier corrida)";
  salida.log(`smoke:limpiar · criterio: ${criterio}`);
  salida.log(`smoke:limpiar · ${hojas.length} hoja(s) declarada(s)`);

  const libros = librosConPestanas(hojas);
  let borradas = 0;
  let fallos = 0;
  let pendientes = 0;
  let cuota = false;
  let sinRevisar = 0;

  for (let indice = 0; indice < libros.length; indice += 1) {
    if (cuota) {
      sinRevisar += 1;
      continue;
    }
    const libro = libros[indice];
    try {
      const resultado = await limpiarLibro({ token, libro, telefono, red: peticion, salida });
      borradas += resultado.borradas;
      fallos += resultado.fallos;
      pendientes += resultado.pendientes;
      if (resultado.cuota) {
        cuota = true;
        sinRevisar += libros.length - indice - 1;
      }
    } catch (error) {
      if (!esCuotaAgotada(error)) {
        salida.error(`smoke:limpiar · libro ${libro.id}: ${mensajeDe(error)}`);
        fallos += 1;
        continue;
      }
      cuota = true;
      sinRevisar += libros.length - indice;
      salida.log(`smoke:limpiar · libro ${libro.id}: ${mensajeDe(error)}`);
    }
  }

  salida.log(`\nsmoke:limpiar · ${borradas} fila(s) de prueba borradas en ${hojas.length} hoja(s)`);
  if (cuota) {
    salida.log(`smoke:limpiar · incompleta por cuota: ${pendientes} filas sin borrar`);
    if (sinRevisar > 0) salida.log(`smoke:limpiar · ${sinRevisar} libro(s) sin revisar por cuota`);
    salida.log("smoke:limpiar · la cuota de Google no es un fallo del despliegue: se reintenta en la próxima corrida");
  }
  if (fallos > 0) {
    salida.log(`smoke:limpiar · ${fallos} hoja(s) con error: revisa los mensajes de arriba`);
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
