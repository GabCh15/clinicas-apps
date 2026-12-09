/**
 * El clic de WhatsApp, de la respuesta del endpoint a la fila de `WHATSAPP`.
 *
 * Vive aparte del arnés y de la hoja para poder probarlo sin navegador y sin
 * Google: la respuesta del endpoint se evalúa con su contrato (`200`, `ok:true`
 * y `recorded:true`) y la fila se busca POR NOMBRE de cabecera, nunca por
 * posición. Es la parte determinista del smoke; `arnes.mjs` sólo pulsa y
 * observa la red, y `run.mjs` lee la hoja real.
 *
 * Cuatro causas de `recorded:false` (cada una deja su línea en el registro del
 * proceso) se nombran TODAS en el rojo cuando la fila no se escribió: el
 * endpoint no las devuelve en el cuerpo a propósito (el cliente es un
 * `sendBeacon` que nadie lee), así que el smoke no inventa cuál fue —enseña las
 * cuatro y su línea para que la corrida se pueda diagnosticar—.
 */
import {
  ALCANCE_LECTURA,
  leerFilasDeHoja,
  leerTitulosDePestanas,
  tokenDeAcceso,
} from "./hoja.mjs";
import { normalizar } from "./limpiar-plan.mjs";

/** Pestaña que escribe el endpoint y que el smoke tiene que leer. */
export const WHATSAPP_TAB = "WHATSAPP";

/** Ruta del endpoint que comparte Cloudflare y Node. */
export const WHATSAPP_CLICK_PATH = "/api/whatsapp-click";

/** Petición que cuenta como clic: POST a la ruta del endpoint. */
export const PATRON_WHATSAPP_CLICK = /\/api\/whatsapp-click(?:\?|$)/;

/** Parámetro que identifica la fila de ESTA corrida dentro de `LANDING`. */
export const PARAM_MARCADOR_WHATSAPP = "smoke_run";

/**
 * Líneas de registro de las cuatro causas de `recorded:false`. Se nombran todas
 * porque el cuerpo de la respuesta no trae el motivo: elegir una sería inventar.
 */
export const CAUSAS_RECORDED_FALSE = [
  "whatsapp_click_sheet_skipped_mock — la corrida lleva SHEETS_MOCK=1 y el endpoint no escribe en la hoja",
  "whatsapp_click_sheet_skipped_missing_sheet_id — falta SHEET_ID_<CLINICA> en el entorno del endpoint",
  "whatsapp_click_sheet_skipped_no_fetch — el proceso no tiene fetch disponible para llamar a Sheets",
  "whatsapp_click_sheet_error — Sheets falló al crear la pestaña, alinear la cabecera o añadir la fila (el error completo está en el registro)",
];

/** ¿Esta petición de red es el clic de WhatsApp? (método y ruta) */
export function esClicWhatsAppDeRed(peticion) {
  if (!peticion) return false;
  if (String(peticion.method?.() ?? "").toUpperCase() !== "POST") return false;
  return PATRON_WHATSAPP_CLICK.test(String(peticion.url?.() ?? ""));
}

/** Añade el marcador único de la corrida a la query del smoke. */
export function consultaConMarcador(consulta, marcador) {
  const base = String(consulta ?? "").trim();
  const cola = `${PARAM_MARCADOR_WHATSAPP}=${encodeURIComponent(String(marcador ?? ""))}`;
  return base ? `${base}&${cola}` : cola;
}

/** El cuerpo de una respuesta en una línea, para el rojo. */
function cuerpoEnUnaLinea(cuerpo) {
  if (cuerpo === null || cuerpo === undefined) return "";
  const texto = typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo);
  return texto.length > 300 ? `${texto.slice(0, 300)}…` : texto;
}

/**
 * Causas de una respuesta del endpoint. Vacío = `200`, `ok:true` y
 * `recorded:true` (el clic se aceptó y la fila se escribió).
 *
 * `clic` es `{ respuesta: { status, url, cuerpo } }` o `{ fallo }` cuando la
 * petición no obtuvo respuesta. Sin respuesta también es rojo: el clic pudo
 * llegar al botón y no salir el beacon.
 */
export function causasDeClicWhatsApp(clic) {
  if (clic?.fallo) {
    return [`la petición a /api/whatsapp-click no obtuvo respuesta del servidor: ${clic.fallo}`];
  }
  const respuesta = clic?.respuesta;
  if (!respuesta) {
    return [
      "no salió ninguna petición POST a /api/whatsapp-click: el clic no llegó al botón o su listener no envió el beacon",
    ];
  }
  const status = Number(respuesta.status ?? 0);
  const cuerpo = respuesta.cuerpo;
  const detalle = cuerpoEnUnaLinea(cuerpo);
  const conCuerpo = detalle ? ` con ${detalle}` : " sin cuerpo";
  if (status !== 200) {
    return [`el POST a /api/whatsapp-click respondió ${status || "(sin respuesta)"}${conCuerpo}`];
  }
  if (!cuerpo || typeof cuerpo !== "object" || Array.isArray(cuerpo)) {
    return [`el POST a /api/whatsapp-click respondió 200 sin un cuerpo JSON de objeto${conCuerpo}`];
  }
  if (cuerpo.ok !== true) {
    return [`el POST a /api/whatsapp-click respondió 200 con ok:${JSON.stringify(cuerpo.ok)}${conCuerpo}`];
  }
  if (cuerpo.recorded !== true) {
    return [
      `el endpoint aceptó el clic pero NO escribió la fila (200, ok:true, recorded:${JSON.stringify(cuerpo.recorded)}). ` +
        `Causas posibles, cada una con su línea de registro: ${CAUSAS_RECORDED_FALSE.join("; ")}`,
    ];
  }
  return [];
}

/** Columna de la cabecera viva por NOMBRE; nunca por posición fija. */
export function columnasDeWhatsApp(cabecera) {
  const celdas = (cabecera ?? []).map(normalizar);
  const buscar = (...nombres) => {
    for (const nombre of nombres) {
      const indice = celdas.indexOf(nombre);
      if (indice !== -1) return indice;
    }
    return -1;
  };
  const columnas = {
    fecha: buscar("FECHA"),
    landing: buscar("LANDING"),
    slug: buscar("SLUG"),
    boton: buscar("BOTON"),
    seccion: buscar("SECCION"),
    texto: buscar("TEXTO"),
  };
  const faltan = [];
  if (columnas.landing === -1) faltan.push("LANDING");
  if (columnas.slug === -1) faltan.push("SLUG");
  if (columnas.boton === -1) faltan.push("BOTON");
  if (columnas.seccion === -1) faltan.push("SECCION");
  return { columnas, faltan, celdas };
}

function valorDeCelda(fila, indice) {
  return indice >= 0 ? String(fila?.[indice] ?? "").trim() : "";
}

/** Valor de relleno que el endpoint escribe cuando el cliente no declara botón. */
export const VALOR_RELLENO_WHATSAPP = "sin-declarar";

/**
 * Lo que el beacon envió no sirve como criterio.
 *
 * La fila se compara con el cuerpo REAL del POST a `/api/whatsapp-click`. Si
 * ese cuerpo no se capturó, o sus campos vienen vacíos (o con el relleno
 * `sin-declarar`), comparar contra ellos sería comparar contra nada: la fila
 * no se da por buena.
 *
 * `seccion` vacía es la excepción que el propio componente documenta: un botón
 * flotante sin ancestro con id ni sección envía `""` a propósito. Se compara
 * vacía y se deja como diagnóstico; inventar una sección sería peor.
 */
export function fallosDelBeacon(enviado) {
  if (!enviado || typeof enviado !== "object" || Array.isArray(enviado)) {
    return [
      "no se capturó el cuerpo del beacon a /api/whatsapp-click: la fila no se puede comparar con lo enviado",
    ];
  }
  const fallos = [];
  const slug = String(enviado.slug ?? "").trim();
  const boton = String(enviado.boton ?? "").trim();
  if (!slug) fallos.push("el beacon a /api/whatsapp-click no envió SLUG (vacío)");
  if (!boton) {
    fallos.push("el beacon a /api/whatsapp-click no envió BOTON (vacío)");
  } else if (boton === VALOR_RELLENO_WHATSAPP) {
    fallos.push(
      `el beacon a /api/whatsapp-click envió BOTON ${JSON.stringify(VALOR_RELLENO_WHATSAPP)}: es el relleno del endpoint, no un botón localizado`,
    );
  }
  return fallos;
}

/** ¿La SECCION enviada viene vacía? (diagnóstico, no rojo: lo dice el contrato) */
export function seccionVaciaEnBeacon(enviado) {
  return Boolean(enviado) && !String(enviado.seccion ?? "").trim();
}

/**
 * La fila recién escrita, buscada por el marcador único de la corrida. Sin
 * marcador (pruebas de la lógica), la última fila de `WHATSAPP` con `test=1` y
 * la ruta declarada: `:append` escribe al final, así que la última es la nueva.
 *
 * El criterio de SLUG, BOTON y SECCION es `enviado`, el cuerpo REAL del beacon
 * a `/api/whatsapp-click`; los literales que antes se escribían a mano en
 * `landings.config.mjs` ya no deciden nada.
 *
 * Devuelve `{ estado: "encontrada", fila, valores, fallos }` cuando la fila
 * existe (con `fallos` si no coincide con el beacon), `{ estado: "ausente",
 * motivo }` cuando no hay ninguna, o `{ estado: "cabecera-invalida", motivo }`
 * cuando la pestaña no tiene las columnas por las que se alinea.
 */
function urlDeLanding(valor) {
  try {
    return new URL(String(valor ?? ""), "http://smoke.invalid");
  } catch {
    return null;
  }
}

/** La fila es de prueba sólo si su LANDING trae `test=1` (no `test=10`). */
export function esLandingDePrueba(landing) {
  const url = urlDeLanding(landing);
  return Boolean(url && url.searchParams.get("test") === "1");
}

function rutaDeLanding(valor) {
  const url = urlDeLanding(valor);
  if (!url) return "";
  return url.pathname.replace(/\/+$/, "") || "/";
}

function rutaNormalizada(ruta) {
  return String(ruta ?? "").replace(/\/+$/, "") || "/";
}

/** Slug que el componente deduce de la ruta (último segmento). */
export function slugDeRuta(ruta) {
  const partes = rutaNormalizada(ruta).split("/").filter(Boolean);
  return partes.length > 0 ? partes[partes.length - 1] : "";
}

/**
 * La fila recién escrita, buscada por el marcador único de la corrida. Sin
 * marcador (pruebas de la lógica), la última fila de `WHATSAPP` con `test=1` y
 * la ruta declarada: `:append` escribe al final, así que la última es la nueva.
 *
 * Devuelve `{ estado: "encontrada", fila, valores, fallos }` cuando la fila
 * existe (con `fallos` si no coincide con el cuerpo REAL del beacon a
 * `/api/whatsapp-click`), `{ estado: "ausente", motivo }` cuando no hay
 * ninguna, o `{ estado: "cabecera-invalida", motivo }` cuando la pestaña no
 * tiene las columnas por las que se alinea.
 */
export function buscaFilaWhatsApp(filas, { enviado, ruta, marcador } = {}) {
  const cabecera = filas?.[0] ?? [];
  const { columnas, faltan } = columnasDeWhatsApp(cabecera);
  if (faltan.length > 0) {
    return {
      estado: "cabecera-invalida",
      motivo: `la cabecera de «${WHATSAPP_TAB}» no tiene ${faltan.join(" ni ")} (leída: ${(cabecera ?? []).join(" | ") || "(vacía)"})`,
    };
  }

  const objetivo = String(marcador ?? "");
  let elegida = null;
  for (let indice = 1; indice < (filas?.length ?? 0); indice += 1) {
    const fila = filas[indice] ?? [];
    const landing = valorDeCelda(fila, columnas.landing);
    if (!esLandingDePrueba(landing)) continue;
    const url = urlDeLanding(landing);
    if (objetivo) {
      if (url.searchParams.get(PARAM_MARCADOR_WHATSAPP) !== objetivo) continue;
      // El marcador es de la CORRIDA, no de la landing: dos landings de la misma
      // clínica comparten hoja y pestaña, así que sin la ruta se cogía la fila
      // de la otra (`/imp` cuando se probaba `/navidad`, `/av-asturias` cuando se
      // probaba `/moratalaz`) y el rojo culpaba a la landing equivocada.
      // El marcador es de la CORRIDA, no de la landing: dos landings de la misma
      // clínica comparten hoja y pestaña, así que sin la ruta se cogía la fila
      // de la otra (`/imp` cuando se probaba `/navidad`, `/av-asturias` cuando se
      // probaba `/moratalaz`) y el rojo culpaba a la landing equivocada.
      if (ruta && rutaDeLanding(landing) !== rutaNormalizada(ruta)) continue;
    } else if (ruta && rutaDeLanding(landing) !== rutaNormalizada(ruta)) {
      continue;
    }
    elegida = { numeroFila: indice + 1, valores: fila, landing };
  }

  if (!elegida) {
    const referencia = objetivo ? `con ${PARAM_MARCADOR_WHATSAPP}=${objetivo}` : `de ${ruta || "(sin ruta)"}`;
    return {
      estado: "ausente",
      motivo: `no hay ninguna fila de prueba en «${WHATSAPP_TAB}» ${referencia}`,
    };
  }

  const numeroFila = elegida.numeroFila;
  const valores = elegida.valores;
  const fallos = [...fallosDelBeacon(enviado)];
  const comparar = (campo, esperado, recibido) => {
    const espera = String(esperado ?? "").trim();
    const tiene = String(recibido ?? "").trim();
    if (espera !== tiene) {
      fallos.push(
        `la fila ${numeroFila} de «${WHATSAPP_TAB}» tiene ${campo} ${JSON.stringify(tiene)} y el beacon envió ${JSON.stringify(espera)}`,
      );
    }
  };
  comparar("SLUG", enviado?.slug, valorDeCelda(valores, columnas.slug));
  comparar("BOTON", enviado?.boton, valorDeCelda(valores, columnas.boton));
  comparar("SECCION", enviado?.seccion, valorDeCelda(valores, columnas.seccion));

  return {
    estado: "encontrada",
    fila: numeroFila,
    valores,
    landing: elegida.landing,
    fallos,
  };
}

const INTENTOS_LECTURA = 8;
const ESPERA_LECTURA_MS = 1_200;
const ESPERA_MAXIMA_MS = 6_000;

function esperaDelIntento(intento, esperaMs) {
  if (!(esperaMs > 0)) return Promise.resolve();
  const ms = Math.min(esperaMs * intento, ESPERA_MAXIMA_MS);
  return new Promise((resolver) => setTimeout(resolver, ms));
}

/**
 * Comprueba la fila del clic en la pestaña `WHATSAPP` real.
 *
 * - Si la pestaña no existe, es rojo con su causa: el endpoint debía crearla en
 *   el primer clic.
 * - Se RELEE en cada intento (una lectura de Sheets es una foto) con espera
 *   creciente, y se para en cuanto aparece la fila del marcador de esta corrida.
 * - No se escribe ni se borra nada desde aquí: la limpieza la hace
 *   `npm run smoke:limpiar`.
 */
export async function verificarFilaWhatsApp({
  credenciales,
  hoja,
  enviado,
  ruta,
  marcador,
  intentos = INTENTOS_LECTURA,
  esperaMs = ESPERA_LECTURA_MS,
  fetchFn = fetch,
} = {}) {
  if (!credenciales) {
    return { estado: "no-verificable", motivo: "sin GOOGLE_SA_JSON (ni en el entorno ni en .env)" };
  }
  let token;
  try {
    token = await tokenDeAcceso(credenciales, credenciales?.alcance ?? ALCANCE_LECTURA, fetchFn);
  } catch (error) {
    return { estado: "no-verificable", motivo: String(error?.message ?? error) };
  }

  let titulos;
  try {
    titulos = await leerTitulosDePestanas({ token, hoja, fetchFn });
  } catch (error) {
    return { estado: "no-verificable", motivo: String(error?.message ?? error) };
  }
  if (!titulos.includes(hoja?.tab ?? WHATSAPP_TAB)) {
    return {
      estado: "ausente",
      motivo: `la pestaña «${hoja?.tab ?? WHATSAPP_TAB}» no existe en el libro: el endpoint debía crearla al registrar el clic`,
    };
  }

  let ultimo;
  for (let intento = 1; intento <= intentos; intento += 1) {
    let filas;
    try {
      filas = await leerFilasDeHoja({ token, hoja, fetchFn });
    } catch (error) {
      return { estado: "no-verificable", motivo: String(error?.message ?? error) };
    }
    const resultado = buscaFilaWhatsApp(filas, { enviado, ruta, marcador });
    if (resultado.estado === "encontrada" || resultado.estado === "cabecera-invalida") {
      return { ...resultado, cabecera: filas[0] ?? [] };
    }
    ultimo = resultado;
    if (intento < intentos) await esperaDelIntento(intento, esperaMs);
  }
  return ultimo ?? { estado: "ausente", motivo: `no hay fila de prueba en «${WHATSAPP_TAB}»` };
}

/**
 * Causas y notas del clic de WhatsApp para el veredicto de una landing.
 *
 * La respuesta manda: si no es 200/ok/recorded, la fila no se busca y el rojo
 * ya nombra la causa (las cuatro de `recorded:false`, si es el caso). Con
 * `recorded:true` se exige además la fila y sus tres valores declarados.
 */
export function evaluarClicWhatsApp({ clic, fila, enviado } = {}) {
  const causas = [];
  const notas = [];
  const deRespuesta = causasDeClicWhatsApp(clic);
  if (deRespuesta.length > 0) {
    causas.push(...deRespuesta);
    return { causas, notas };
  }
  if (!fila) {
    causas.push(
      "el endpoint registró el clic (recorded:true) pero el smoke no comprobó la fila de «WHATSAPP»: falta la lectura de la hoja",
    );
    return { causas, notas };
  }
  if (fila.estado === "encontrada") {
    if (fila.fallos.length > 0) causas.push(...fila.fallos);
    else {
      notas.push(
        `clic de WhatsApp registrado en la fila ${fila.fila} de «${WHATSAPP_TAB}» · SLUG ${JSON.stringify(String(enviado?.slug ?? "").trim())} · BOTON ${JSON.stringify(String(enviado?.boton ?? "").trim())} · SECCION ${JSON.stringify(String(enviado?.seccion ?? "").trim())}`,
      );
      if (seccionVaciaEnBeacon(enviado)) {
        notas.push(
          "SECCION vacía en el beacon: el botón no está dentro de una sección identificable; se compara vacía, sin inventar una",
        );
      }
    }
  } else if (fila.estado === "no-verificable") {
    notas.push(`fila de WhatsApp no verificable: ${fila.motivo ?? "sin credenciales"}`);
  } else {
    causas.push(`el clic de WhatsApp no se pudo comprobar en la pestaña «${WHATSAPP_TAB}»: ${fila.motivo ?? fila.estado}`);
  }
  return { causas, notas };
}
