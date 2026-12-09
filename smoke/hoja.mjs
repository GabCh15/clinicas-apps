/**
 * ¿La fila llegó a la hoja?
 *
 * Se lee la pestaña acotada: cabecera (una fila) y, en la MISMA petición
 * (`values:batchGet`), la ventana de filas que interesa. La cuota de Sheets se
 * cuenta en PETICIONES por minuto y usuario, no en celdas: por eso lo que ahorra
 * cuota es juntar rangos en una petición, no leer menos celdas.
 *
 * Credenciales: `GOOGLE_SA_JSON` del entorno y, si no está, el `.env` del repo
 * (el mismo camino que `scripts/verificar-ingesta.mjs`). Sin credenciales la
 * fila se declara «no verificable» y la landing puede quedar verde con las
 * otras cuatro condiciones (decisión del dueño, Q2B).
 *
 * NUNCA se escribe ni se borra un valor desde aquí: el smoke reporta la fila y
 * `smoke:limpiar` la borra (sólo si cumple sus dos condiciones). Lo único que sí
 * cambia es la VISIBILIDAD de la fila: el smoke la oculta en cuanto comprueba
 * que está escrita, para no dejar una fila de prueba a la vista de la clínica
 * (`ocultarFila`). Ocultar no toca el dato, es reversible y no altera lo que el
 * smoke verifica.
 */
import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";
import { CuotaAgotadaError, pedirConEspera } from "./limpiar-plan.mjs";

const ARCHIVO_ENV = new URL("../.env", import.meta.url);
export const ALCANCE_LECTURA = "https://www.googleapis.com/auth/spreadsheets.readonly";
/** Escritura: la usan `smoke:limpiar` (borrar sus filas de prueba) y el smoke
 * (ocultar la fila en cuanto la escribe). */
export const ALCANCE_ESCRITURA = "https://www.googleapis.com/auth/spreadsheets";

function base64url(datos) {
  return Buffer.from(datos)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function normalizaJson(texto) {
  return texto.trim().replace(/^"|"$/g, "");
}

/**
 * Credenciales de la cuenta de servicio, o `null` si no hay.
 * Nunca se imprime su contenido.
 */
export function cargarCredenciales(alcance = ALCANCE_LECTURA) {
  const candidatos = [];
  if (process.env.GOOGLE_SA_JSON) candidatos.push(process.env.GOOGLE_SA_JSON);
  try {
    const texto = readFileSync(ARCHIVO_ENV, "utf8");
    const linea = texto.split(/\r?\n/).find((fila) => fila.startsWith("GOOGLE_SA_JSON="));
    if (linea) candidatos.push(linea.slice("GOOGLE_SA_JSON=".length));
  } catch {
    // No hay .env: se sigue con lo que haya en el entorno.
  }
  for (const candidato of candidatos) {
    try {
      const credenciales = JSON.parse(normalizaJson(candidato));
      if (credenciales.client_email && credenciales.private_key) return { ...credenciales, alcance };
    } catch {
      // Una credencial ilegible se ignora: se informa como «no verificable».
    }
  }
  return null;
}

export async function tokenDeAcceso(
  credenciales,
  alcance = credenciales?.alcance ?? ALCANCE_LECTURA,
  fetchFn = fetch,
) {
  const ahora = Math.floor(Date.now() / 1000);
  const cabecera = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const cuerpo = base64url(
    JSON.stringify({
      iss: credenciales.client_email,
      scope: alcance,
      aud: "https://oauth2.googleapis.com/token",
      iat: ahora,
      exp: ahora + 3600,
    }),
  );
  const firma = base64url(createSign("RSA-SHA256").update(`${cabecera}.${cuerpo}`).sign(credenciales.private_key));
  const respuesta = await fetchFn("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${cabecera}.${cuerpo}.${firma}`,
    }),
  });
  if (!respuesta.ok) {
    throw new Error(`Google rechazó la cuenta de servicio (HTTP ${respuesta.status})`);
  }
  const datos = await respuesta.json();
  if (!datos.access_token) throw new Error("Google no devolvió access_token");
  return datos.access_token;
}

function soloDigitos(valor) {
  return String(valor ?? "").replace(/\D/g, "");
}

/**
 * Motivo por el que la fila no se puede verificar, o `null` si la entrada
 * declara la columna del `ID`.
 *
 * Una landing que espera fila tiene que decir en qué columna vive su `ID`. Sin
 * eso, buscar el id «en cualquier celda» convierte una fila corrida en verde
 * (pasó en Lahera). La única salida es declarar la migración pendiente, y
 * entonces se dice tal cual: no se finge una comprobación que no existe.
 */
export function motivoSinColumnaId(hoja) {
  if (String(hoja?.columnaId ?? "").trim()) return null;
  const migracion = String(hoja?.migracion ?? "").trim();
  if (migracion) return `no verificable — ${migracion}`;
  return "no verificable — la landing no declara columnaId: el ID no se puede comprobar en su columna";
}

/**
 * Busca el rastro del alta en las filas ya leídas.
 *
 * El alta se identifica por su `ID` en SU columna, como el sistema entero. Si
 * la entrada no declara `columnaId`, NO se cae a un atajo que busca el id en
 * cualquier celda: se devuelve «no verificable» con el motivo. `permitirSinColumna`
 * existe sólo para la comprobación de AUSENCIA (un honeypot que escribe el id en
 * cualquier celda ya es rojo; ahí la búsqueda ancha es la correcta).
 */
export function buscaFila(filas, { leadId, telefono, columnaId, permitirSinColumna = false }) {
  const objetivoId = String(leadId ?? "").trim();
  const objetivoTel = soloDigitos(telefono).slice(-9);
  const columnaDeclarada = String(columnaId ?? "").trim();
  const indiceId = columnaDeclarada
    ? (filas[0] ?? []).findIndex(
        (nombre) => String(nombre ?? "").trim().toUpperCase() === columnaDeclarada.toUpperCase(),
      )
    : -1;

  if (objetivoId && !columnaDeclarada && !permitirSinColumna) {
    return {
      estado: "no-verificable",
      motivo: motivoSinColumnaId({ columnaId }),
    };
  }

  if (objetivoId && indiceId >= 0) {
    for (let indice = 0; indice < filas.length; indice += 1) {
      const fila = filas[indice] ?? [];
      if (String(fila[indiceId] ?? "").trim() === objetivoId) {
        return { estado: "encontrada", fila: indice + 1, por: "lead_id", valores: fila };
      }
    }
  }

  // El `ID` existe pero no está en su columna: la fila está corrida. También
  // cuando la cabecera ni siquiera tiene la columna declarada.
  if (objetivoId && columnaDeclarada) {
    for (let indice = 0; indice < filas.length; indice += 1) {
      const fila = filas[indice] ?? [];
      const columna = fila.findIndex((celda) => String(celda ?? "").trim() === objetivoId);
      if (columna < 0) continue;
      if (indiceId < 0) {
        return {
          estado: "corrida",
          fila: indice + 1,
          motivo: `la hoja no tiene la columna «${columnaDeclarada}»: el ID está fuera de su columna y la fila está corrida`,
          valores: fila,
        };
      }
      const letra = String.fromCharCode(65 + columna);
      return {
        estado: "corrida",
        fila: indice + 1,
        motivo: `el ID está en la columna ${letra} y su columna es «${columnaId}»: la fila está corrida`,
        valores: fila,
      };
    }
  }

  // Sin columna declarada y con `permitirSinColumna` (ausencia): se conserva la
  // búsqueda ancha. Es la única que puede ver un honeypot que escribe fuera de
  // su sitio, y para una AUSENCIA eso ya es el rojo.
  if (objetivoId && (permitirSinColumna || !columnaDeclarada)) {
    for (let indice = 0; indice < filas.length; indice += 1) {
      const fila = filas[indice] ?? [];
      if (fila.some((celda) => String(celda ?? "").trim() === objetivoId)) {
        return { estado: "encontrada", fila: indice + 1, por: "lead_id", valores: fila };
      }
    }
  }
  if (!objetivoTel) return { estado: "ausente", motivo: "sin lead_id ni teléfono que buscar" };
  for (let indice = 0; indice < filas.length; indice += 1) {
    const fila = filas[indice] ?? [];
    if (fila.some((celda) => soloDigitos(celda).slice(-9) === objetivoTel)) {
      return { estado: "encontrada", fila: indice + 1, por: "telefono", valores: fila };
    }
  }
  return { estado: "ausente", motivo: `no hay fila con lead_id ${objetivoId || "(sin id)"} ni con el teléfono de prueba` };
}

/**
 * ¿Cada campo que el smoke escribió cayó en SU columna?
 *
 * La fila puede existir y estar bien de contenido y aun así estar corrida una
 * columna: así se descubrió en Lahera (2026-12-05), donde el `:append` de Sheets
 * escribió la fila entera en B en vez de A, el `ID` no quedó bajo su columna y
 * el paso 2 del cuestionario no encontraba el alta. El smoke tardó días en
 * verlo porque solo comprobaba que la fila existiera.
 *
 * Cada `campo` con `columna` declara en qué columna de la hoja tiene que
 * aparecer su valor. Se compara por nombre de columna de la fila 1, sin
 * normalizar acentos; el teléfono se compara por sus últimos 9 dígitos porque
 * la hoja puede mostrarlo con prefijo o con formato.
 *
 * Devuelve la lista de fallos: vacía = todo en su sitio.
 */
export function compruebaColumnas({ cabecera, valores, campos }) {
  const fallos = [];
  // Sin la fila leída no hay nada que comprobar: quien llama no la trajo (una
  // prueba que solo simula el estado, un camino que no pudo leer la hoja). Eso
  // no es un verde, es «no comprobado», y se dice en la nota de la hoja.
  if (!Array.isArray(cabecera) || !Array.isArray(valores)) return fallos;
  const fila = valores;
  for (const campo of campos ?? []) {
    const columna = campo.columna;
    if (!columna) continue;
    const indice = (cabecera ?? []).findIndex(
      (nombre) => String(nombre ?? "").trim().toUpperCase() === String(columna).trim().toUpperCase(),
    );
    if (indice < 0) {
      fallos.push(`la hoja no tiene la columna «${columna}» (la espera el campo «${campo.sel}»)`);
      continue;
    }
    const esperado = String(campo.valor ?? "");
    const recibido = String(fila[indice] ?? "");
    const esTelefono = /telefono/i.test(columna);
    const igual = esTelefono
      ? soloDigitos(recibido).slice(-9) === soloDigitos(esperado).slice(-9)
      : recibido.trim() === esperado.trim();
    if (!igual) {
      fallos.push(
        `el campo «${campo.sel}» debía estar en «${columna}» y la fila tiene ahí ${JSON.stringify(recibido)}`,
      );
    }
  }
  return fallos;
}

/**
 * Filas de prueba: ocultarlas en cuanto se escriben.
 *
 * El smoke escribe filas «SMOKE QA» en la hoja REAL. La limpieza las borra en la
 * corrida siguiente, así que mientras están la clínica las ve en su cola de
 * trabajo y las confunde con pacientes. Ocultarlas es reversible, no toca el
 * dato y no cambia nada de lo que el smoke comprueba: la fila sigue existiendo y
 * se sigue leyendo por columna.
 *
 * Un fallo al ocultar NUNCA rompe la corrida: se devuelve el motivo y quien
 * llama lo deja en las notas. Tapar una fila de prueba es una cortesía; perder
 * el veredicto de una landing por eso sería peor que la fila a la vista.
 */

/** Cache de `hoja.id#tab` → sheetId: los títulos se leen UNA vez por corrida. */
async function gidDeTab({ token, hoja, fetchFn = fetch, gids }) {
  const clave = `${hoja.id}#${hoja.tab}`;
  if (gids?.has(clave)) return gids.get(clave);
  const campos = encodeURIComponent("sheets.properties(title,sheetId)");
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${hoja.id}?fields=${campos}`;
  const respuesta = await fetchFn(url, { headers: { authorization: `Bearer ${token}` } });
  if (!respuesta.ok) throw new Error(`Sheets respondió HTTP ${respuesta.status} al leer las pestañas`);
  const datos = await respuesta.json();
  const pestaña = (datos.sheets ?? []).find((entrada) => entrada?.properties?.title === hoja.tab);
  const gid = pestaña?.properties?.sheetId;
  if (typeof gid !== "number") throw new Error(`la hoja no tiene la pestaña «${hoja.tab}»`);
  gids?.set(clave, gid);
  return gid;
}

/**
 * Oculta (`hiddenByUser`) la fila de prueba indicada, con el `sheetId` REAL de su
 * pestaña. Devuelve `{ estado: "oculta" }` o `{ estado: "no-oculta", motivo }`, y
 * NUNCA lanza: el veredicto del smoke no depende de esto.
 *
 * `gids` es opcional y sirve para no pedir los títulos una vez por fila.
 */
/**
 * `batchUpdate` de ocultar con reintento para 429 y 5xx (espera creciente).
 * Un fallo al ocultar no cambia el veredicto del smoke: solo se anota.
 */
async function ocultarConReintento(url, init, { fetchFn = fetch, intentos = 4, esperaMs = 700 } = {}) {
  let respuesta;
  for (let intento = 1; intento <= intentos; intento += 1) {
    try {
      respuesta = await fetchFn(url, init);
      const reintentable = respuesta.status === 429 || respuesta.status >= 500;
      if (!reintentable || intento === intentos) return respuesta;
    } catch (error) {
      if (intento === intentos) throw error;
    }
    if (esperaMs > 0) await new Promise((resolver) => setTimeout(resolver, esperaMs * 2 ** (intento - 1)));
  }
  return respuesta;
}

export async function ocultarFila({ token, hoja, fila, fetchFn = fetch, gids } = {}) {
  if (!token) return { estado: "no-oculta", motivo: "sin token de escritura para ocultar la fila" };
  if (!(Number(fila) >= 2)) {
    return { estado: "no-oculta", motivo: `fila inválida para ocultar: ${fila}` };
  }
  const indice = Number(fila);
  try {
    const sheetId = await gidDeTab({ token, hoja, fetchFn, gids });
    // Ocultar es una comodidad para la clínica, pero no puede quedar a medias por
    // el ritmo de la propia corrida: Google limita (429) y una corrida hace
    // cientos de peticiones. Se reintenta lo reintentable y se rinde en silencio.
    const respuesta = await ocultarConReintento(
      `https://sheets.googleapis.com/v4/spreadsheets/${hoja.id}:batchUpdate`,
      {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({
          requests: [
            {
              updateDimensionProperties: {
                range: { sheetId, dimension: "ROWS", startIndex: indice - 1, endIndex: indice },
                properties: { hiddenByUser: true },
                fields: "hiddenByUser",
              },
            },
          ],
        }),
      },
      { fetchFn },
    );
    if (!respuesta.ok) {
      return { estado: "no-oculta", motivo: `Sheets respondió HTTP ${respuesta.status} al ocultar` };
    }
    return { estado: "oculta" };
  } catch (error) {
    return { estado: "no-oculta", motivo: String(error?.message ?? error) };
  }
}

/**
 * Lecturas de la comprobación de la fila.
 *
 * Una lectura de Sheets es una FOTO, no la hoja: la corrida del 2026-12-08 (KP,
 * filas 107-110 de `LEADS`) enseñó las dos formas en que una foto miente. La
 * fila se escribió y la lectura no la traía —la app y Google no son el mismo
 * reloj—, y una lectura ancha (`A:AD`) puede venir corta. Por eso la
 * comprobación RELEE en cada intento (nunca decide con la foto anterior), espera
 * un poco más cada vez y, cuando la lectura ancha no trae la fila, la busca
 * DIRIGIDA por su `ID` en su columna: si la fila está en la hoja, se encuentra.
 * Lo que no puede pasar es que una foto vieja diga «no llegó».
 */
const INTENTOS_LECTURA = 8;
const ESPERA_LECTURA_MS = 1_200;

/**
 * Los metadatos del libro: pestaña, `sheetId` real y tamaño de la rejilla. */
export async function metadatosDePestanas({ token, id, red = {} } = {}) {
  const campos = encodeURIComponent("sheets.properties(sheetId,title,gridProperties(rowCount,columnCount))");
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${id}?fields=${campos}`;
  const respuesta = await pedirConEspera(url, { headers: { authorization: `Bearer ${token}` } }, red);
  if (!respuesta.ok) throw errorDeRespuesta(respuesta, "al leer las pestañas");
  const datos = await respuesta.json();
  const mapa = new Map();
  for (const hoja of datos.sheets ?? []) {
    const propiedades = hoja.properties ?? {};
    if (typeof propiedades.title !== "string") continue;
    const alto = Number(propiedades.gridProperties?.rowCount);
    const ancho = Number(propiedades.gridProperties?.columnCount);
    mapa.set(propiedades.title, {
      sheetId: propiedades.sheetId,
      alto: Number.isFinite(alto) && alto > 0 ? alto : null,
      ancho: Number.isFinite(ancho) && ancho > 0 ? ancho : null,
    });
  }
  return mapa;
}

/** Error de una respuesta de Sheets: un 429 es cuota, no un fallo de verdad. */
export function errorDeRespuesta(respuesta, contexto) {
  const mensaje = `Sheets respondió HTTP ${respuesta.status} ${contexto}`;
  return respuesta.status === 429 ? new CuotaAgotadaError(mensaje) : new Error(mensaje);
}

/**
 * Varios rangos en UNA petición (`values:batchGet`).
 *
 * Es la forma de gastar UNA lectura donde antes se gastaban varias: la cuota
 * son peticiones por minuto, no celdas. Devuelve un array alineado con
 * `rangos` (`[]` cuando el rango no trae valores).
 */
export async function leerRangosEnBloque({ token, id, rangos, red = {} } = {}) {
  const lista = (rangos ?? []).filter((rango) => typeof rango === "string" && rango !== "");
  if (lista.length === 0) return [];
  const consulta = lista.map((rango) => `ranges=${encodeURIComponent(rango)}`).join("&");
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${id}/values:batchGet?${consulta}&majorDimension=ROWS`;
  const respuesta = await pedirConEspera(url, { headers: { authorization: `Bearer ${token}` } }, red);
  if (!respuesta.ok) throw errorDeRespuesta(respuesta, "al leer la hoja");
  const datos = await respuesta.json();
  const bloques = Array.isArray(datos.valueRanges) ? datos.valueRanges : [];
  return lista.map((_, indice) => {
    const valores = bloques[indice]?.values;
    return Array.isArray(valores) ? valores : [];
  });
}

/**
 * Relee en BLOQUE todas las filas que se van a borrar de un libro.
 *
 * Antes se releía una por una (una lectura por fila). Ahora van todas en un
 * `batchGet` —y pueden ser de VARIAS pestañas del mismo libro, porque los rangos
 * de un `batchGet` cruzan pestañas—: se verifican todas y sólo entonces se
 * borra. El borrado sigue siendo una escritura por fila (`deleteDimension`),
 * que no gasta cuota de lectura.
 *
 * `peticiones` es `[{ tab, filas, ancho }]`. Devuelve un `Map` con clave
 * `«tab»:numero` → celdas releídas, o `null` si la fila ya no existe.
 */
export async function leerFilasEnBloque({ token, id, peticiones, red = {} } = {}) {
  const claves = [];
  for (const peticion of peticiones ?? []) {
    const numeros = [...new Set((peticion.filas ?? []).map(Number).filter((numero) => numero >= 2))].sort(
      (a, b) => a - b,
    );
    const ultima = peticion.ancho ? letraDeColumna(peticion.ancho - 1) : "AZ";
    for (const numero of numeros) claves.push({ tab: peticion.tab, numero, ultima });
  }
  const releidas = new Map();
  if (claves.length === 0) return releidas;
  for (let inicio = 0; inicio < claves.length; inicio += 20) {
    const trozo = claves.slice(inicio, inicio + 20);
    const rangos = trozo.map(({ tab, numero, ultima }) => `'${tab}'!A${numero}:${ultima}${numero}`);
    const bloques = await leerRangosEnBloque({ token, id, rangos, red });
    trozo.forEach(({ tab, numero }, indice) => {
      const fila = bloques[indice]?.[0];
      releidas.set(`${tab}:${numero}`, Array.isArray(fila) && fila.length > 0 ? fila : null);
    });
  }
  return releidas;
}
/**
 * Lecturas que tiene que aguantar una AUSENCIA de fila. Una sola lectura es una
 * foto: si la hoja tarda en reflejar la escritura, la foto viene vacía y un
 * honeypot roto pasaría por bueno. Con tres lecturas repartidas en la misma
 * ventana de tiempo, la ausencia se sostiene.
 */
const LECTURAS_AUSENCIA = 3;
/** Tope de una espera suelta; la ventana completa ronda la medio minuto. */
const ESPERA_MAXIMA_MS = 6_000;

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

/** Una lectura concreta de la pestaña (`'tab'!rango`). */
async function leerRango({ token, hoja, rango, fetchFn = fetch }) {
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${hoja.id}/values/${encodeURIComponent(rango)}?majorDimension=ROWS`;
  const respuesta = await fetchFn(url, { headers: { authorization: `Bearer ${token}` } });
  if (!respuesta.ok) {
    throw errorDeRespuesta(respuesta, `al leer «${hoja.tab}»`);
  }
  const datos = await respuesta.json();
  return Array.isArray(datos.values) ? datos.values : [];
}

async function leerFilas({ token, hoja, fetchFn = fetch }) {
  return leerRango({ token, hoja, rango: `'${hoja.tab}'!A:AD`, fetchFn });
}

/** Filas de la pestaña (`A:AD`) con un token ya emitido. */
export async function leerFilasDeHoja({ token, hoja, fetchFn = fetch }) {
  return leerFilas({ token, hoja, fetchFn });
}

/** Títulos de las pestañas del libro (sólo metadatos, sin leer celdas). */
export async function leerTitulosDePestanas({ token, hoja, fetchFn = fetch }) {
  const campos = encodeURIComponent("sheets.properties(title)");
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${hoja.id}?fields=${campos}`;
  const respuesta = await fetchFn(url, { headers: { authorization: `Bearer ${token}` } });
  if (!respuesta.ok) {
    throw new Error(`Sheets respondió HTTP ${respuesta.status} al leer las pestañas`);
  }
  const datos = await respuesta.json();
  return (datos.sheets ?? [])
    .map((entrada) => entrada?.properties?.title)
    .filter((titulo) => typeof titulo === "string");
}

/**
 * Lee la fila POR SU ID, sin depender de la lectura ancha.
 *
 * Primero el `ID` en SU columna (`A:A`, o la que declare la cabecera); con el
 * número de fila que sale de ahí, la fila entera (`A{n}:AD{n}`). Es la lectura
 * que hoy encuentra las filas que la foto ancha no trajo. Devuelve
 * `{ fila, valores } | null`.
 */
async function filaDirigidaPorId({ token, hoja, leadId, cabecera, fetchFn = fetch }) {
  const objetivo = String(leadId ?? "").trim();
  const columnaId = String(hoja?.columnaId ?? "").trim();
  if (!objetivo || !columnaId) return null;
  const indiceId = (cabecera ?? []).findIndex(
    (nombre) => String(nombre ?? "").trim().toUpperCase() === columnaId.toUpperCase(),
  );
  if (indiceId < 0) return null;
  const letra = letraDeColumna(indiceId);
  const columna = await leerRango({ token, hoja, rango: `'${hoja.tab}'!${letra}:${letra}`, fetchFn });
  let fila = 0;
  // De abajo arriba: si el ID se repite, la fila buena es la última escrita.
  for (let indice = columna.length - 1; indice >= 1; indice -= 1) {
    const celda = String(columna[indice]?.[0] ?? "").trim();
    if (celda === objetivo) {
      fila = indice + 1;
      break;
    }
  }
  if (fila < 2) return null;
  const filaLeida = await leerRango({
    token,
    hoja,
    rango: `'${hoja.tab}'!A${fila}:AD${fila}`,
    fetchFn,
  });
  const valores = filaLeida[0];
  return Array.isArray(valores) ? { fila, valores } : null;
}

function esperaDelIntento(intento, esperaMs) {
  if (!(esperaMs > 0)) return Promise.resolve();
  const ms = Math.min(esperaMs * intento, ESPERA_MAXIMA_MS);
  return new Promise((resolver) => setTimeout(resolver, ms));
}

/**
 * Comprueba la fila del alta. Devuelve
 * `{ estado: "encontrada", fila } | { estado: "corrida", fila, motivo } |
 *  { estado: "ausente", motivo } | { estado: "no-verificable", motivo }`.
 *
 * Cada intento LEE de nuevo: la comprobación no reutiliza una lectura anterior
 * (esa foto es justo la que no traía la fila). Entre intento e intento espera un
 * poco más, y si la lectura ancha no trae la fila la busca dirigida por su `ID`.
 * Una fila con el `ID` fuera de su columna se devuelve como `corrida`: no es un
 * problema de tiempo, es el rojo.
 */
export async function verificarFila({
  credenciales,
  hoja,
  leadId,
  telefono,
  intentos = INTENTOS_LECTURA,
  esperaMs = ESPERA_LECTURA_MS,
  fetchFn = fetch,
}) {
  const columnaId = hoja?.columnaId;
  // Sin `columnaId` no se lee nada: la comprobación no puede decir «encontrada»
  // si no sabe dónde tiene que estar el `ID`. La migración pendiente se dice
  // con su motivo, no se convierte en un verde silencioso.
  const sinColumna = motivoSinColumnaId(hoja);
  if (sinColumna) return { estado: "no-verificable", motivo: sinColumna };
  if (!credenciales) {
    return { estado: "no-verificable", motivo: "sin GOOGLE_SA_JSON (ni en el entorno ni en .env)" };
  }
  let token;
  try {
    token = await tokenDeAcceso(credenciales, credenciales?.alcance ?? ALCANCE_LECTURA, fetchFn);
  } catch (error) {
    return { estado: "no-verificable", motivo: String(error?.message ?? error) };
  }
  for (let intento = 1; intento <= intentos; intento += 1) {
    let filas;
    try {
      filas = await leerFilas({ token, hoja, fetchFn });
    } catch (error) {
      return { estado: "no-verificable", motivo: String(error?.message ?? error) };
    }
    const cabecera = filas[0] ?? [];
    const resultado = buscaFila(filas, { leadId, telefono, columnaId });
    if (resultado.estado === "encontrada" || resultado.estado === "corrida") {
      // La fila y la cabecera viajan juntas: quien llama comprueba que cada
      // campo cayó en SU columna (`compruebaColumnas`), no solo que la fila
      // exista. Una fila corrida también «existe» y hay que decir cuál es.
      return { ...resultado, cabecera };
    }
    // La lectura ancha no la trae: se busca por su ID en su columna.
    let dirigida;
    try {
      dirigida = await filaDirigidaPorId({ token, hoja, leadId, cabecera, fetchFn });
    } catch (error) {
      return { estado: "no-verificable", motivo: String(error?.message ?? error) };
    }
    if (dirigida) {
      return { ...resultado, estado: "encontrada", fila: dirigida.fila, por: "lead_id", valores: dirigida.valores, cabecera };
    }
    if (intento < intentos) await esperaDelIntento(intento, esperaMs);
  }
  return { estado: "ausente", motivo: `no hay fila con lead_id ${leadId ?? "(sin id)"}` };
}

/**
 * Comprueba que el alta NO escribió fila.
 *
 * Se usa para las variantes que deben quedarse fuera de la hoja (honeypot, un
 * envío rechazado). Es la comprobación más peligrosa del arnés: un falso verde
 * aquí significa decir «no se escribió» sobre un honeypot roto que sí está
 * metiendo leads de bots en la hoja de la clínica.
 *
 * Por eso la comprobación es ASIMÉTRICA:
 * - una fila encontrada es un rojo INMEDIATO, sin esperar nada más;
 * - una ausencia tiene que SOSTENERSE en varias lecturas separadas (una sola
 *   lectura de Sheets es una foto, y una hoja lenta la devuelve vacía).
 *
 * El coste en tiempo es el mismo que antes (`ESPERA_LECTURA_MS * (n - 1)`), pero
 * con tres lecturas en vez de una.
 *
 * Devuelve `{ estado: "ausente", lecturas }` si no hay rastro, `{ estado:
 * "encontrada", fila }` si lo hay (que es el rojo) y `{ estado:
 * "no-verificable" }` sin credenciales.
 */
export async function verificarAusenciaFila({
  credenciales,
  hoja,
  leadId,
  telefono,
  lecturas = LECTURAS_AUSENCIA,
  esperaMs = ESPERA_LECTURA_MS,
  fetchFn = fetch,
}) {
  if (!credenciales) {
    return { estado: "no-verificable", motivo: "sin GOOGLE_SA_JSON (ni en el entorno ni en .env)" };
  }
  let token;
  try {
    // El token va por el MISMO `fetchFn` que las lecturas: sin esto una prueba no
    // puede doblar la red y acabaría llamando a Google de verdad.
    token = await tokenDeAcceso(credenciales, credenciales?.alcance ?? ALCANCE_LECTURA, fetchFn);
  } catch (error) {
    return { estado: "no-verificable", motivo: String(error?.message ?? error) };
  }
  const total = Math.max(1, lecturas);
  for (let intento = 1; intento <= total; intento += 1) {
    if (intento > 1) await esperaDelIntento(intento - 1, esperaMs);
    let filas;
    try {
      filas = await leerFilas({ token, hoja, fetchFn });
    } catch (error) {
      return { estado: "no-verificable", motivo: String(error?.message ?? error) };
    }
    // La presencia no se negocia: en cuanto aparece, es el rojo.
    const resultado = buscaFila(filas, { leadId, telefono, permitirSinColumna: true });
    if (resultado.estado === "encontrada") return { ...resultado, lecturas: intento };
  }
  return { estado: "ausente", lecturas: total };
}
