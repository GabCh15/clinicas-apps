/**
 * ¿La fila llegó a la hoja?
 *
 * Se lee la pestaña entera (A:AD) con la cuenta de servicio y se busca el
 * `lead_id` del alta o, si la hoja no lo guarda, el teléfono de prueba. NUNCA
 * se escribe ni se borra nada desde aquí: el smoke reporta la fila para que se
 * limpie a mano.
 *
 * Credenciales: `GOOGLE_SA_JSON` del entorno y, si no está, el `.env` del repo
 * (el mismo camino que `scripts/verificar-ingesta.mjs`). Sin credenciales la
 * fila se declara «no verificable» y la landing puede quedar verde con las
 * otras cuatro condiciones (decisión del dueño, Q2B).
 */
import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";

const ARCHIVO_ENV = new URL("../.env", import.meta.url);
const ALCANCE = "https://www.googleapis.com/auth/spreadsheets.readonly";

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
export function cargarCredenciales() {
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
      if (credenciales.client_email && credenciales.private_key) return credenciales;
    } catch {
      // Una credencial ilegible se ignora: se informa como «no verificable».
    }
  }
  return null;
}

async function tokenDeAcceso(credenciales) {
  const ahora = Math.floor(Date.now() / 1000);
  const cabecera = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const cuerpo = base64url(
    JSON.stringify({
      iss: credenciales.client_email,
      scope: ALCANCE,
      aud: "https://oauth2.googleapis.com/token",
      iat: ahora,
      exp: ahora + 3600,
    }),
  );
  const firma = base64url(createSign("RSA-SHA256").update(`${cabecera}.${cuerpo}`).sign(credenciales.private_key));
  const respuesta = await fetch("https://oauth2.googleapis.com/token", {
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

/** Busca el rastro del alta en las filas ya leídas. */
export function buscaFila(filas, { leadId, telefono }) {
  const objetivoId = String(leadId ?? "").trim();
  const objetivoTel = soloDigitos(telefono).slice(-9);
  for (let indice = 0; indice < filas.length; indice += 1) {
    const fila = filas[indice] ?? [];
    if (objetivoId && fila.some((celda) => String(celda ?? "").trim() === objetivoId)) {
      return { estado: "encontrada", fila: indice + 1, por: "lead_id" };
    }
  }
  if (!objetivoTel) return { estado: "ausente", motivo: "sin lead_id ni teléfono que buscar" };
  for (let indice = 0; indice < filas.length; indice += 1) {
    const fila = filas[indice] ?? [];
    if (fila.some((celda) => soloDigitos(celda).slice(-9) === objetivoTel)) {
      return { estado: "encontrada", fila: indice + 1, por: "telefono" };
    }
  }
  return { estado: "ausente", motivo: `no hay fila con lead_id ${objetivoId || "(sin id)"} ni con el teléfono de prueba` };
}

async function leerFilas({ token, hoja }) {
  const rango = encodeURIComponent(`'${hoja.tab}'!A:AD`);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${hoja.id}/values/${rango}?majorDimension=ROWS`;
  const respuesta = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
  if (!respuesta.ok) {
    throw new Error(`Sheets respondió HTTP ${respuesta.status} al leer «${hoja.tab}»`);
  }
  const datos = await respuesta.json();
  return Array.isArray(datos.values) ? datos.values : [];
}

/**
 * Comprueba la fila del alta. Devuelve
 * `{ estado: "encontrada", fila } | { estado: "ausente", motivo } | { estado: "no-verificable", motivo }`.
 * Reintenta un par de veces: la hoja tarda un instante en reflejar el alta.
 */
export async function verificarFila({ credenciales, hoja, leadId, telefono, intentos = 3, esperaMs = 2_000 }) {
  if (!credenciales) {
    return { estado: "no-verificable", motivo: "sin GOOGLE_SA_JSON (ni en el entorno ni en .env)" };
  }
  let token;
  try {
    token = await tokenDeAcceso(credenciales);
  } catch (error) {
    return { estado: "no-verificable", motivo: String(error?.message ?? error) };
  }
  for (let intento = 1; intento <= intentos; intento += 1) {
    let filas;
    try {
      filas = await leerFilas({ token, hoja });
    } catch (error) {
      return { estado: "no-verificable", motivo: String(error?.message ?? error) };
    }
    const resultado = buscaFila(filas, { leadId, telefono });
    if (resultado.estado === "encontrada") return resultado;
    if (intento < intentos) await new Promise((resolver) => setTimeout(resolver, esperaMs));
  }
  return { estado: "ausente", motivo: `no hay fila con lead_id ${leadId ?? "(sin id)"}` };
}
