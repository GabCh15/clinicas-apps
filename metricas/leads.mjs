/**
 * Lectura y normalización de las hojas de leads.
 *
 * Todo se resuelve por NOMBRE de cabecera (nunca por índice): la hoja viva es
 * del dueño y puede mover o renombrar columnas con espacios, mayúsculas o
 * acentos. Si un campo no está en la cabecera, vale `null` y se informa; no se
 * adivina la columna vecina.
 *
 * Este módulo también concentra el acceso de solo lectura a Google Sheets
 * (service account por JWT, igual que `scripts/verificar-ingesta.mjs`) para que
 * el CLI pueda leer las pestañas sin duplicar la autenticación.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const COLUMNAS_LEADS = Object.freeze({
  id: ["ID"],
  fecha: ["FECHA"],
  nombre: ["NOMBRE"],
  telefono: ["TELEFONO", "MÓVIL", "MOVIL"],
  email: ["EMAIL"],
  utmCampaign: ["UTM_CAMPAIGN"],
  campana: ["CAMPAÑA", "CAMPANA"],
  agendado: ["¿AGENDADO?", "AGENDADO"],
  acudio: ["¿ACUDIÓ?", "ACUDIO", "ACUDIDO"],
  compro: ["¿COMPRÓ?", "COMPRO"],
  presupuesto: ["PRESUPUESTO (€)", "PRESUPUESTO"],
  aceptado: ["ACEPTADO (€)", "ACEPTADO"],
  facturado: ["FACTURACIÓN (€)", "FACTURACION (€)", "FACTURACION", "FACTURADO"],
  intento1: ["INTENTO DE CONTACTO #1", "INTENTO CONTACTO #1"],
  intento2: ["INTENTO DE CONTACTO #2", "INTENTO CONTACTO #2"],
  intento3: ["INTENTO DE CONTACTO #3", "INTENTO CONTACTO #3"],
  intento4: ["INTENTO DE CONTACTO #4", "INTENTO CONTACTO #4"],
  observaciones: ["OBSERVACIONES"],
  motivo: ["MOTIVO DE CONSULTA", "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA"],
  cita: ["FECHA CITA", "FECHA DE CITA"],
  estado: ["ESTADO"],
});

/** Cabecera comparable: sin acentos, mayúsculas, sin `(€)` ni signos ruidosos. */
export function normalizarCabecera(valor) {
  return String(valor ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[€_?¿¡!().\-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
}

/** Resuelve cada campo a su índice 0-based contra la fila 1 viva. */
export function resolverColumnas(cabecera, alias = COLUMNAS_LEADS) {
  const normalizada = (Array.isArray(cabecera) ? cabecera : []).map(normalizarCabecera);
  const columnas = {};
  for (const [campo, nombres] of Object.entries(alias)) {
    columnas[campo] = undefined;
    for (const nombre of nombres) {
      const buscado = normalizarCabecera(nombre);
      const indice = normalizada.indexOf(buscado);
      if (indice >= 0) {
        columnas[campo] = indice;
        break;
      }
    }
  }
  return columnas;
}

/** Importe en formato español (`3.700,00 €`) o plano (`3700`) → número o null. */
export function parsearImporte(valor) {
  if (typeof valor === "number") return Number.isFinite(valor) ? valor : null;
  if (valor === null || valor === undefined) return null;
  let texto = String(valor)
    .replace(/\u00a0/g, " ")
    .replace(/[€$£]/g, "")
    .replace(/\s+/g, "")
    .trim();
  if (texto === "" || texto === "-") return null;

  const tieneComa = texto.includes(",");
  const tienePunto = texto.includes(".");
  if (tieneComa && tienePunto) {
    if (texto.lastIndexOf(",") > texto.lastIndexOf(".")) {
      texto = texto.replace(/\./g, "").replace(",", ".");
    } else {
      texto = texto.replace(/,/g, "");
    }
  } else if (tieneComa) {
    texto = texto.replace(",", ".");
  } else if (tienePunto && /^\d{1,3}(\.\d{3})+$/.test(texto)) {
    texto = texto.replace(/\./g, "");
  }

  if (!/^-?\d+(\.\d+)?$/.test(texto)) return null;
  const numero = Number(texto);
  return Number.isFinite(numero) ? numero : null;
}

/** `dd/mm/yyyy[ hh:mm]`, ISO o serial de Sheets → `YYYY-MM-DD` o null. */
export function parsearFecha(valor) {
  if (valor === null || valor === undefined || valor === "") return null;
  if (valor instanceof Date) {
    return Number.isNaN(valor.getTime()) ? null : valor.toISOString().slice(0, 10);
  }

  const esNumero = typeof valor === "number" || /^\d+(\.\d+)?$/.test(String(valor).trim());
  if (esNumero) {
    const serial = Number(valor);
    if (!Number.isFinite(serial) || serial < 20000 || serial > 80000) return null;
    const fecha = new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86400000);
    return Number.isNaN(fecha.getTime()) ? null : fecha.toISOString().slice(0, 10);
  }

  const texto = String(valor).trim();
  let anio;
  let mes;
  let dia;

  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(texto);
  if (iso) {
    anio = Number(iso[1]);
    mes = Number(iso[2]);
    dia = Number(iso[3]);
  } else {
    const dmy = /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})/.exec(texto);
    if (!dmy) return null;
    dia = Number(dmy[1]);
    mes = Number(dmy[2]);
    anio = Number(dmy[3]);
    if (anio < 100) anio += 2000;
  }

  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return null;
  const fecha = new Date(Date.UTC(anio, mes - 1, dia));
  if (
    Number.isNaN(fecha.getTime()) ||
    fecha.getUTCFullYear() !== anio ||
    fecha.getUTCMonth() !== mes - 1 ||
    fecha.getUTCDate() !== dia
  ) {
    return null;
  }
  return `${String(anio).padStart(4, "0")}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}

/** Desplegables de la hoja: `Sí`, `No` (aunque diga `No, cancela`), `-` → null. */
export function parsearFlag(valor) {
  if (valor === null || valor === undefined) return null;
  const texto = String(valor)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
  if (texto === "" || texto === "-") return null;
  if (/^si(?:\s|$|[.,;:])/.test(texto)) return "Sí";
  if (/^no(?:\s|$|[.,;:])/.test(texto)) return "No";
  return null;
}

const valorCrudo = (fila, indice) => (indice === undefined ? undefined : fila[indice]);

function valorTexto(fila, indice) {
  const crudo = valorCrudo(fila, indice);
  if (crudo === null || crudo === undefined) return null;
  const texto = String(crudo).trim();
  return texto === "" ? null : texto;
}

function valorImporte(fila, indice) {
  return parsearImporte(valorCrudo(fila, indice));
}

/** Texto de componente de clave: NFKD sin acentos, minúsculas, espacios colapsados. */
function normalizarComponenteClave(valor) {
  return String(valor ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Clave estable de un lead: `lead.id` (o `lead.clave` ya asignada) si viene;
 * si no, hash sha256 corto de `telefono_normalizado|fecha_normalizada|nombre_normalizado`.
 * Sin ID y sin ningún dato de identidad → null.
 */
export function claveLead(lead) {
  if (!lead || typeof lead !== "object") return null;
  const guardada = lead.clave;
  if (guardada !== null && guardada !== undefined && String(guardada).trim() !== "") {
    return String(guardada);
  }
  const id = lead.id;
  if (id !== null && id !== undefined && String(id).trim() !== "") return String(id);

  const telefono = claveTelefono(lead.telefono) ?? "";
  const fecha = normalizarComponenteClave(
    lead.fecha ?? parsearFecha(lead.fechaRaw) ?? lead.fechaRaw,
  );
  const nombre = normalizarComponenteClave(lead.nombre);
  if (telefono === "" && fecha === "" && nombre === "") return null;

  return crypto
    .createHash("sha256")
    .update(`${telefono}|${fecha}|${nombre}`)
    .digest("hex")
    .slice(0, 16);
}

/** Una fila de la hoja → un lead normalizado, resuelto por nombre de columna. */
export function normalizarLead(fila, columnas, { tab = null, numeroFila = null } = {}) {
  const intentos = ["intento1", "intento2", "intento3", "intento4"]
    .map((campo) => valorTexto(fila, columnas[campo]))
    .filter(Boolean);

  const lead = {
    fila: numeroFila,
    tab,
    id: valorTexto(fila, columnas.id),
    fecha: parsearFecha(valorCrudo(fila, columnas.fecha)),
    fechaRaw: valorTexto(fila, columnas.fecha),
    nombre: valorTexto(fila, columnas.nombre),
    telefono: valorTexto(fila, columnas.telefono),
    email: valorTexto(fila, columnas.email),
    utmCampaign: valorTexto(fila, columnas.utmCampaign),
    campana: valorTexto(fila, columnas.campana),
    agendado: parsearFlag(valorCrudo(fila, columnas.agendado)),
    acudio: parsearFlag(valorCrudo(fila, columnas.acudio)),
    acudioTexto: valorTexto(fila, columnas.acudio),
    compro: parsearFlag(valorCrudo(fila, columnas.compro)),
    presupuesto: valorImporte(fila, columnas.presupuesto),
    aceptado: valorImporte(fila, columnas.aceptado),
    facturado: valorImporte(fila, columnas.facturado),
    intentos,
    observaciones: valorTexto(fila, columnas.observaciones),
    motivo: valorTexto(fila, columnas.motivo),
    cita: parsearFecha(valorCrudo(fila, columnas.cita)),
    estado: valorTexto(fila, columnas.estado),
  };
  lead.clave = claveLead(lead);
  return lead;
}

/** Matriz de valores de una pestaña (`values` de Sheets) → cabecera + leads. */
export function leerTablaLeads(valores, { tab = null, columnas = COLUMNAS_LEADS } = {}) {
  const filas = Array.isArray(valores) ? valores : [];
  const cabecera = Array.isArray(filas[0]) ? filas[0] : [];
  const indices = resolverColumnas(cabecera, columnas);
  const leads = [];
  for (let i = 1; i < filas.length; i += 1) {
    const fila = filas[i];
    if (!Array.isArray(fila)) continue;
    if (!fila.some((celda) => String(celda ?? "").trim() !== "")) continue;
    leads.push(normalizarLead(fila, indices, { tab, numeroFila: i + 1 }));
  }
  return { tab, cabecera, columnas: indices, leads };
}

/** Clave de dedupe por los últimos 9 dígitos del móvil; sin teléfono → null. */
export function claveTelefono(telefono) {
  const digitos = String(telefono ?? "").replace(/\D/g, "");
  if (digitos === "") return null;
  return digitos.length >= 9 ? digitos.slice(-9) : digitos;
}

export function deduplicarLeads(leads) {
  const vistos = new Set();
  const salida = [];
  for (const lead of leads) {
    const clave = claveTelefono(lead.telefono);
    if (clave !== null) {
      if (vistos.has(clave)) continue;
      vistos.add(clave);
    }
    salida.push(lead);
  }
  return salida;
}

/** Varias pestañas (p. ej. las 3 de Fades) → leads únicos de la clínica. */
export function leerLeadsDeTablas(tablas, clinica = null) {
  const columnas = clinica?.columnas ?? COLUMNAS_LEADS;
  const leads = [];
  for (const { tab, values } of tablas ?? []) {
    leads.push(...leerTablaLeads(values, { tab, columnas }).leads);
  }
  return deduplicarLeads(leads);
}

const redondear = (valor, decimales = 2) => {
  const factor = 10 ** decimales;
  return Math.round((valor + Number.EPSILON) * factor) / factor;
};

/** Contadores y montos del funnel a partir de los leads ya deduplicados. */
export function resumenFunnel(leads) {
  const resumen = {
    leads: 0,
    agendados: 0,
    asistencias: 0,
    pendientes: 0,
    inasistencias: 0,
    presupuestosEntregados: 0,
    presupuestosAceptados: 0,
    presupuestado: 0,
    aceptado: 0,
    facturado: 0,
  };
  for (const lead of leads ?? []) {
    resumen.leads += 1;
    const agendado = parsearFlag(lead.agendado);
    const acudio = parsearFlag(lead.acudio);
    const acudioTexto = String(lead.acudioTexto ?? lead.acudio ?? "")
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
    const reagenda = acudio === "No" && /reagend/.test(acudioTexto);
    if (agendado === "Sí") resumen.agendados += 1;
    if (acudio === "Sí") resumen.asistencias += 1;
    if (acudio === "No" && !reagenda) resumen.inasistencias += 1;
    if ((lead.presupuesto ?? 0) > 0) resumen.presupuestosEntregados += 1;
    if ((lead.aceptado ?? 0) > 0) resumen.presupuestosAceptados += 1;
    resumen.presupuestado += lead.presupuesto ?? 0;
    resumen.aceptado += lead.aceptado ?? 0;
    resumen.facturado += lead.facturado ?? 0;
  }
  resumen.pendientes = resumen.agendados - resumen.asistencias - resumen.inasistencias;
  resumen.presupuestado = redondear(resumen.presupuestado);
  resumen.aceptado = redondear(resumen.aceptado);
  resumen.facturado = redondear(resumen.facturado);
  return resumen;
}

/* --------------------------------------------------------------------------
 * Google Sheets (solo lectura): JWT de service account + values.get
 * ------------------------------------------------------------------------ */

const b64url = (texto) => Buffer.from(texto).toString("base64url");

/** Token de acceso de Google a partir de `GOOGLE_SA_JSON` (JSON ya parseado). */
export async function crearTokenGoogle(sa, { fetch: buscar = globalThis.fetch } = {}) {
  if (!sa || !sa.client_email || !sa.private_key) {
    throw new Error("GOOGLE_SA_JSON incompleto: faltan client_email o private_key");
  }
  if (typeof buscar !== "function") throw new Error("falta la función de red para pedir el token de Google");

  const ahora = Math.floor(Date.now() / 1000);
  const cabecera = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(
    JSON.stringify({
      iss: sa.client_email,
      scope: "https://www.googleapis.com/auth/spreadsheets",
      aud: "https://oauth2.googleapis.com/token",
      exp: ahora + 3600,
      iat: ahora,
    }),
  )}`;
  const firma = crypto
    .createSign("RSA-SHA256")
    .update(cabecera)
    .sign(sa.private_key.replace(/\\n/g, "\n"));
  const respuesta = await buscar("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${cabecera}.${firma.toString("base64url")}`,
    }),
  });
  const cuerpo = await respuesta.json().catch(() => ({}));
  if (!cuerpo.access_token) {
    throw new Error(`Google no devolvió token: ${JSON.stringify(cuerpo).slice(0, 200)}`);
  }
  return cuerpo.access_token;
}

const CACHE_TOKEN_GOOGLE = new Map();
const MARGEN_TOKEN_MS = 60_000;
const TOKEN_URI_OAUTH_DEFECTO = "https://oauth2.googleapis.com/token";

function rutaTokenOAuthLocal(env) {
  if (env?.GOOGLE_TOKEN_FILE) return env.GOOGLE_TOKEN_FILE;
  const base = env?.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  return path.join(base, "gentle-ai", "google-token.json");
}

function leerJsonLocal(leerArchivo, ruta) {
  return JSON.parse(String(leerArchivo(ruta, "utf8")));
}

function tokenEnCache(clave, ahora) {
  const entrada = CACHE_TOKEN_GOOGLE.get(clave);
  if (!entrada) return null;
  if (entrada.expiraEn === null || entrada.expiraEn - ahora > MARGEN_TOKEN_MS) {
    return entrada.accessToken;
  }
  return null;
}

/**
 * Token de acceso a Google: usa `GOOGLE_SA_JSON` si está; si no, el token
 * OAuth local que mantiene `gdrive` (`google-token.json`, refrescándolo con
 * `google-client.json` cuando venció). Cachea el token en memoria del proceso.
 */
export async function obtenerTokenGoogle({
  env = process.env,
  fetch: buscar = globalThis.fetch,
  leerArchivo = fs.readFileSync,
  ahora = Date.now(),
} = {}) {
  const tiempo = typeof ahora === "function" ? ahora() : ahora;
  const crudo = env?.GOOGLE_SA_JSON;
  if (crudo) {
    const clave = `sa:${crudo}`;
    const cacheado = tokenEnCache(clave, tiempo);
    if (cacheado) return cacheado;
    let sa;
    try {
      sa = JSON.parse(crudo);
    } catch {
      throw new Error("GOOGLE_SA_JSON no es un JSON válido");
    }
    const token = await crearTokenGoogle(sa, { fetch: buscar });
    CACHE_TOKEN_GOOGLE.set(clave, { accessToken: token, expiraEn: null });
    return token;
  }

  const rutaToken = rutaTokenOAuthLocal(env);
  const clave = `oauth:${rutaToken}`;
  const cacheado = tokenEnCache(clave, tiempo);
  if (cacheado) return cacheado;

  let tokenLocal;
  try {
    tokenLocal = leerJsonLocal(leerArchivo, rutaToken);
  } catch {
    throw new Error(`falta GOOGLE_SA_JSON o el token OAuth local (${rutaToken})`);
  }
  if (!tokenLocal || typeof tokenLocal !== "object" || !tokenLocal.access_token) {
    throw new Error(`falta GOOGLE_SA_JSON o el token OAuth local (${rutaToken})`);
  }

  const expiracion = Number(tokenLocal.expiry);
  if (Number.isFinite(expiracion) && expiracion - tiempo > MARGEN_TOKEN_MS) {
    CACHE_TOKEN_GOOGLE.set(clave, {
      accessToken: tokenLocal.access_token,
      expiraEn: expiracion,
    });
    return tokenLocal.access_token;
  }

  const rutaCliente = path.join(path.dirname(rutaToken), "google-client.json");
  let cliente;
  try {
    cliente = leerJsonLocal(leerArchivo, rutaCliente);
  } catch {
    throw new Error(`token OAuth local vencido y falta google-client.json (${rutaCliente})`);
  }
  const datosCliente = cliente?.installed ?? cliente?.web ?? cliente;
  const clientId = datosCliente?.client_id;
  const clientSecret = datosCliente?.client_secret;
  if (!clientId || !clientSecret) {
    throw new Error(
      `google-client.json incompleto: faltan client_id o client_secret (${rutaCliente})`,
    );
  }
  if (!tokenLocal.refresh_token) {
    throw new Error(`token OAuth local vencido y sin refresh_token (${rutaToken})`);
  }
  if (typeof buscar !== "function") {
    throw new Error("falta la función de red para refrescar el token OAuth de Google");
  }

  const tokenUri = datosCliente?.token_uri || TOKEN_URI_OAUTH_DEFECTO;
  const respuesta = await buscar(tokenUri, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: tokenLocal.refresh_token,
    }),
  });
  const cuerpo = await respuesta.json().catch(() => ({}));
  if (!cuerpo?.access_token) {
    const estado = respuesta?.status ? ` (${respuesta.status})` : "";
    throw new Error(
      `Google no devolvió token al refrescar OAuth${estado}: ${JSON.stringify(cuerpo).slice(0, 200)}`,
    );
  }
  const expiraEn = Number.isFinite(Number(cuerpo.expires_in))
    ? tiempo + Number(cuerpo.expires_in) * 1000
    : null;
  CACHE_TOKEN_GOOGLE.set(clave, { accessToken: cuerpo.access_token, expiraEn });
  return cuerpo.access_token;
}

/** Lee un rango de una hoja (solo lectura) con reintento ante cuota. */export async function leerRangoSheets({
  sheetId,
  rango,
  accessToken,
  fetch: buscar = globalThis.fetch,
}) {
  if (typeof buscar !== "function") throw new Error("falta la función de red para leer Google Sheets");
  if (!accessToken) throw new Error("falta el token de Google para leer la hoja");
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(rango)}`;
  for (let intento = 0; intento < 3; intento += 1) {
    const respuesta = await buscar(url, {
      headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
    });
    const cuerpo = await respuesta.json().catch(() => ({}));
    if (respuesta.ok) return Array.isArray(cuerpo.values) ? cuerpo.values : [];
    const cuota = respuesta.status === 429 || respuesta.status >= 500;
    if (!cuota || intento === 2) {
      throw new Error(
        `no se pudo leer ${rango} de la hoja ${sheetId} (${respuesta.status}): ${JSON.stringify(cuerpo).slice(0, 200)}`,
      );
    }
    await new Promise((esperar) => setTimeout(esperar, 2000 * (intento + 1)));
  }
  return [];
}

/** Lee todas las pestañas de leads declaradas por la clínica (rango A:AG). */
export async function leerLeadsDeSheets(
  clinica,
  { accessToken, fetch: buscar = globalThis.fetch, leerRango = leerRangoSheets, rango = "A:AG" } = {},
) {
  const tablas = [];
  for (const tab of clinica.tabsLeads) {
    const rangoHoja = `'${String(tab).replace(/'/g, "''")}'!${rango}`;
    const values = await leerRango({
      sheetId: clinica.sheetId,
      rango: rangoHoja,
      accessToken,
      fetch: buscar,
    });
    tablas.push({ tab, values });
  }
  return leerLeadsDeTablas(tablas, clinica);
}
