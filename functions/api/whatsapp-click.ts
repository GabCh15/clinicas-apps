import type { Env } from "./adapters/base";
import { isAllowedClinic } from "../../src/config/clinic";
import { formatMadridDateTime } from "./_lib/notify";
import {
  createServiceAccountJwt,
  ensureHeaderAndAppend,
  requestAccessTokenCached,
  type FetchLike,
} from "./adapters/sheets";

/**
 * S22 · Clic en un botón de WhatsApp.
 *
 * El dueño lo pidió así: "requiero agregar notificación de clic en botón
 * WhatsApp a todas las clínicas". Este handler es el ÚNICO sitio con la lógica:
 * el destino Cloudflare (`functions/api/whatsapp-click.ts`, este archivo) y el
 * destino Node (`src/pages/api/whatsapp-click.ts`) lo comparten, igual que
 * `handleLeadRequest` en `lead.ts`.
 *
 * DESTINO: la hoja de la clínica, no el correo. El primer intento avisaba por
 * Brevo y el dueño lo rechazó por coste ("nos llena el rate limit de brevo"):
 * 300 correos/día gratis se agotan con un clic por correo. Ahora cada clic es
 * UNA fila en la pestaña `WHATSAPP` de la hoja de esa clínica
 * (`SHEET_ID_<CLINICA>`, la misma que recibe sus leads). Sin freno de un
 * minuto: el coste lo paga la hoja, no el buzón.
 *
 * La pestaña es NUESTRA (no es una pestaña del dueño): se crea con su cabecera
 * si falta y, si ya existe con otra cabecera, la fila se alinea POR NOMBRE sin
 * reordenar nada del dueño.
 *
 * Contrato de respuesta (SIEMPRE 200, nunca lanza):
 * - `{ ok: true, recorded: true }`   clic aceptado y fila escrita.
 * - `{ ok: true, recorded: false }`  clic aceptado, fila NO escrita (sin
 *   `SHEET_ID_<CLINICA>`, `SHEETS_MOCK=1` o fallo de Sheets). El motivo queda
 *   en el registro del proceso.
 * - `{ ok: false, error }`           entrada rechazada (`invalid_body`,
 *   `unknown_clinic`). También deja rastro.
 *
 * Nunca 4xx/5xx a propósito: el cliente es un `navigator.sendBeacon` que se
 * dispara mientras la pestaña navega a WhatsApp. Un error HTTP no aportaría
 * nada (nadie lo lee) y una excepción sí podría romper el listener.
 */

/** Ruta que consume el componente (`src/components/WhatsAppTracking.astro`). */
export const WHATSAPP_CLICK_PATH = "/api/whatsapp-click";

/** Pestaña que escribe este handler. La app la crea y la mantiene. */
export const WHATSAPP_SHEET_TAB = "WHATSAPP";

/**
 * Columnas de la pestaña `WHATSAPP`, en este orden. Nada de datos personales:
 * el clic no pasa por ningún formulario, así que no hay nombre, teléfono ni IP
 * que guardar (y nada se inventa).
 *
 * S3 · `BOTON`, `SECCION` y `TEXTO` (el «dónde» del clic) van AL FINAL y las
 * ocho primeras no se reordenan: las pestañas `WHATSAPP` que ya existen siguen
 * funcionando sin migración manual porque la fila se alinea por nombre.
 */
export const WHATSAPP_SHEET_HEADER = [
  "FECHA",
  "LANDING",
  "SLUG",
  "UTM_SOURCE",
  "UTM_MEDIUM",
  "UTM_CAMPAIGN",
  "UTM_CONTENT",
  "UTM_TERM",
  "BOTON",
  "SECCION",
  "TEXTO",
] as const;

/**
 * Sitio del botón cuando el cliente no lo declara (ni lo deduce del DOM).
 * Nunca se deja la columna vacía ni se inventa una etiqueta que no toque.
 */
export const WHATSAPP_SHEET_UNKNOWN_SITE = "sin-declarar";

const SHEETS_API = "https://sheets.googleapis.com/v4/spreadsheets";

/**
 * Pestañas ya confirmadas en este isolate. Evita una lectura de metadatos por
 * clic: el coste del camino caliente queda en token (cacheado) + append.
 */
const knownTabs = new Set<string>();

/** Vacía la memoria de pestañas confirmadas (tests y arranque limpio). */
export function clearWhatsAppClickSheetCache(): void {
  knownTabs.clear();
}

/** Variable de entorno con la hoja de la clínica, igual que la usan los leads. */
export function whatsappSheetIdEnvName(clinic: string): string {
  return `SHEET_ID_${clinic.trim().toUpperCase().replace(/-/g, "_")}`;
}

export interface WhatsAppClickResponse {
  status: number;
  json: Record<string, unknown>;
}

export interface WhatsAppClickOptions {
  fetchFn?: typeof fetch;
  /** Reloj inyectable: la FECHA de la fila y el JWT usan el mismo instante. */
  now?: Date;
}

/** Tope de longitud de los campos de texto que viajan a la hoja. */
const MAX_TEXT_LEN = 300;

/**
 * Recorta y sanea un campo de texto libre que acaba en la fila: sin caracteres
 * de control (una celda no lleva saltos de línea) y con tope.
 */
function cleanText(value: unknown): string {
  if (typeof value !== "string") return "";
  // Los caracteres de control (incluidos saltos de línea) no viajan a la hoja.
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, MAX_TEXT_LEN);
}

/** Token seguro para los logs: sin espacios ni saltos de línea, con tope. */
function logToken(value: unknown): string {
  const clean = typeof value === "string" ? value.trim().toLowerCase() : "";
  const safe = clean.replace(/[^a-z0-9_.@-]/g, "").slice(0, 40);
  return safe || "desconocida";
}

/**
 * UTMs: sólo pares string→string no vacíos y sanitizados, con la clave en
 * minúsculas (los parámetros de campaña son `utm_*` en minúsculas). Un objeto
 * con basura (números, objetos, claves raras) se descarta en vez de propagarse
 * a la fila.
 */
function cleanUtms(value: unknown): Record<string, string> {
  let raw = value;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      return {};
    }
  }
  if (typeof raw !== "object" || raw === null) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.trim().toLowerCase().slice(0, 40);
    if (!key) continue;
    const text = cleanText(v);
    if (text.length === 0) continue;
    out[key] = text;
  }
  return out;
}

/**
 * Cuerpo de la petición: JSON (fetch) o el texto plano de `sendBeacon`. Un
 * `sendBeacon` con `FormData` llega como pares `k=v`; también se acepta.
 * Cualquier cosa ilegible devuelve `null` (→ `invalid_body`).
 */
async function readPayload(request: Request): Promise<Record<string, unknown> | null> {
  let text: string;
  try {
    text = await request.text();
  } catch {
    return null;
  }
  const trimmed = text.trim();
  if (trimmed.length === 0) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    // Beacon con parámetros de formulario: `clinic=goi&slug=peques&utms=...`.
    // Sin un `=` no es un formulario: es basura ilegible (`invalid_body`), no
    // una clave inventada sin clínica que acabaría como `unknown_clinic`.
    if (!trimmed.includes("=")) return null;
    const params = new URLSearchParams(trimmed);
    const out: Record<string, unknown> = {};
    for (const [key, value] of params) out[key] = value;
    return Object.keys(out).length > 0 ? out : null;
  }
}

/** Credenciales de la Service Account, mismo contrato que los adapters de lead. */
function serviceAccountFrom(env: Env): { clientEmail: string; privateKey: string } {
  const raw = env.GOOGLE_SA_JSON;
  if (!raw) throw new Error("missing GOOGLE_SA_JSON");
  let parsed: { client_email?: unknown; private_key?: unknown };
  try {
    parsed = JSON.parse(raw) as { client_email?: unknown; private_key?: unknown };
  } catch {
    throw new Error("invalid GOOGLE_SA_JSON");
  }
  if (typeof parsed.client_email !== "string" || typeof parsed.private_key !== "string") {
    throw new Error("invalid GOOGLE_SA_JSON");
  }
  // Las claves en env suelen traer "\n" literales: se normalizan a saltos PEM.
  return {
    clientEmail: parsed.client_email,
    privateKey: parsed.private_key.replace(/\\n/g, "\n"),
  };
}

/**
 * Fila del clic, en el orden de `WHATSAPP_SHEET_HEADER`. `FECHA` va en hora de
 * Madrid con el mismo formato humano que las pestañas de campaña
 * (`dd/mm/yyyy HH:mm`, ver `formatKpCampaignDate`).
 *
 * `boton` nunca queda vacío (`sin-declarar`); `seccion` y `texto` quedan vacíos
 * sólo si el cliente no encontró nada que registrar: no se rellena por suposición.
 */
export function whatsappClickSheetRow(args: {
  slug: string;
  landing: string;
  utms: Record<string, string>;
  boton: string;
  seccion: string;
  texto: string;
  now: Date;
}): string[] {
  const utm = (key: string) => args.utms[key] ?? "";
  return [
    formatMadridDateTime(args.now),
    args.landing,
    args.slug,
    utm("utm_source"),
    utm("utm_medium"),
    utm("utm_campaign"),
    utm("utm_content"),
    utm("utm_term"),
    args.boton,
    args.seccion,
    args.texto,
  ];
}

/**
 * Garantiza que la pestaña existe: lee los títulos del libro (solo metadatos) y
 * la crea con `addSheet` si falta. Nunca toca las pestañas del dueño.
 *
 * La confirmación se recuerda por isolate: en caliente no suma ninguna llamada.
 * Lanza `sheets_read_failed`/`sheets_append_failed` con el status HTTP (sin
 * cuerpo: el body de Google puede traer datos) si la API rechaza la petición.
 */
async function ensureWhatsAppSheetTab(args: {
  fetchFn: FetchLike;
  accessToken: string;
  sheetId: string;
  tab: string;
}): Promise<void> {
  const { fetchFn, accessToken, sheetId, tab } = args;
  const key = `${sheetId}::${tab}`;
  if (knownTabs.has(key)) return;
  const auth = { Authorization: `Bearer ${accessToken}` };
  const fields = encodeURIComponent("sheets.properties.title");
  const res = await fetchFn(`${SHEETS_API}/${sheetId}?fields=${fields}`, { headers: auth });
  if (!res.ok) throw new Error(`sheets_read_failed:${res.status}`);
  const json = (await res.json()) as { sheets?: Array<{ properties?: { title?: unknown } }> };
  const exists = (json.sheets ?? []).some((entry) => entry?.properties?.title === tab);
  if (!exists) {
    const created = await fetchFn(`${SHEETS_API}/${sheetId}:batchUpdate`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ requests: [{ addSheet: { properties: { title: tab } } }] }),
    });
    if (!created.ok) throw new Error(`sheets_append_failed:${created.status}`);
  }
  knownTabs.add(key);
}

/**
 * Punto de entrada compartido por los dos destinos. Nunca lanza: como mucho
 * devuelve `{ ok: false }` y escribe el motivo en el registro.
 *
 * Una escritura por clic (`values:append`). Si la red deja el clic sin
 * registrar NO se reintenta en bucle: se anota el error y se responde igual
 * (el clic ya está hecho en el navegador y nadie lee la respuesta).
 */
export async function handleWhatsAppClick(
  request: Request,
  env: Env,
  opts: WhatsAppClickOptions = {},
): Promise<WhatsAppClickResponse> {
  const now = opts.now ?? new Date();
  const payload = await readPayload(request);
  if (payload === null) {
    console.warn("whatsapp_click_rejected:invalid_body");
    return { status: 200, json: { ok: false, error: "invalid_body" } };
  }

  const rawClinic = cleanText(payload.clinic);
  const clinic = rawClinic.toLowerCase();
  if (!isAllowedClinic(clinic)) {
    // Clínica desconocida: se rechaza (nada de filas en hojas de origenes
    // inventados) y queda rastro con el valor recibido, saneado para el log.
    console.warn(`whatsapp_click_rejected:unknown_clinic:${logToken(rawClinic)}`);
    return { status: 200, json: { ok: false, error: "unknown_clinic" } };
  }

  const slug = cleanText(payload.slug) || "general";
  const landing = cleanText(payload.landing);
  const utms = cleanUtms(payload.utms);
  // S2 · el «dónde»: sitio del botón (nunca vacío), sección y texto visible.
  const boton = cleanText(payload.boton) || WHATSAPP_SHEET_UNKNOWN_SITE;
  const seccion = cleanText(payload.seccion);
  const texto = cleanText(payload.texto);

  // Corrida local o e2e (`SHEETS_MOCK=1`): mismo criterio que el aviso de lead.
  // Sin esto, un dev o un e2e escribiría clics de prueba en la hoja real.
  if (env.SHEETS_MOCK === "1") {
    console.warn(`whatsapp_click_sheet_skipped_mock:${clinic}:${slug}`);
    return { status: 200, json: { ok: true, recorded: false } };
  }

  const envName = whatsappSheetIdEnvName(clinic);
  const sheetId = env[envName]?.trim();
  if (!sheetId) {
    // Sin hoja no hay dónde registrar: que quede en el registro, no en silencio.
    console.warn(`whatsapp_click_sheet_skipped_missing_sheet_id:${clinic}`);
    return { status: 200, json: { ok: true, recorded: false } };
  }

  const fetchFn =
    opts.fetchFn ?? (typeof globalThis.fetch === "function" ? globalThis.fetch : undefined);
  if (!fetchFn) {
    console.warn(`whatsapp_click_sheet_skipped_no_fetch:${clinic}:${slug}`);
    return { status: 200, json: { ok: true, recorded: false } };
  }

  try {
    const sa = serviceAccountFrom(env);
    const jwt = await createServiceAccountJwt(sa.clientEmail, sa.privateKey);
    const accessToken = await requestAccessTokenCached(fetchFn, jwt, sa.clientEmail);
    await ensureWhatsAppSheetTab({
      fetchFn,
      accessToken,
      sheetId,
      tab: WHATSAPP_SHEET_TAB,
    });
    // Alineación por nombre contra la fila 1 viva: si la pestaña ya existía con
    // otra cabecera, cada valor entra bajo su columna y la fila 1 del dueño no
    // se reordena (las columnas que falten se agregan al final, un PUT).
    await ensureHeaderAndAppend({
      fetchFn,
      accessToken,
      sheetId,
      tab: WHATSAPP_SHEET_TAB,
      header: [...WHATSAPP_SHEET_HEADER],
      row: whatsappClickSheetRow({ slug, landing, utms, boton, seccion, texto, now }),
    });
    return { status: 200, json: { ok: true, recorded: true } };
  } catch (err) {
    // El registro de un clic NUNCA rompe nada: ni la navegación, ni el listener.
    console.warn(`whatsapp_click_sheet_error:${clinic}:${slug}`, err);
    return { status: 200, json: { ok: true, recorded: false } };
  }
}
