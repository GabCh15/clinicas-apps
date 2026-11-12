import type { Env } from "./adapters/base";
import { isAllowedClinic } from "../../src/config/clinic";
import {
  DEFAULT_NOTIFY_FROM,
  DEFAULT_NOTIFY_TO,
  sendWhatsAppClickNotification,
} from "./_lib/notify";

/**
 * S22 · Clic en un botón de WhatsApp.
 *
 * El dueño lo pidió así: "requiero agregar notificación de clic en botón
 * WhatsApp a todas las clínicas". Este handler es el ÚNICO sitio con la lógica:
 * el destino Cloudflare (`functions/api/whatsapp-click.ts`, este archivo) y el
 * destino Node (`src/pages/api/whatsapp-click.ts`) lo comparten, igual que
 * `handleLeadRequest` en `lead.ts`.
 *
 * Contrato de respuesta (SIEMPRE 200, nunca lanza):
 * - `{ ok: true, sent: true }`   clic aceptado y correo aceptado por Brevo.
 * - `{ ok: true, throttled: true }` clic aceptado pero dentro del minuto de
 *   freno: NO se manda correo.
 * - `{ ok: true, sent: false }`  clic aceptado, correo no enviado (sin
 *   `BREVO_API_KEY`, `SHEETS_MOCK=1` o fallo de Brevo). El motivo queda en el
 *   registro del proceso.
 * - `{ ok: false, error }`       entrada rechazada (`invalid_body`,
 *   `unknown_clinic`). También deja rastro.
 *
 * Nunca 4xx/5xx a propósito: el cliente es un `navigator.sendBeacon` que se
 * dispara mientras la pestaña navega a WhatsApp. Un error HTTP no aportaría
 * nada (nadie lo lee) y una excepción sí podría romper el listener.
 */

/** Ruta que consume el componente (`src/components/WhatsAppTracking.astro`). */
export const WHATSAPP_CLICK_PATH = "/api/whatsapp-click";

/**
 * Freno de volumen: como máximo UN aviso por minuto por `clinic+slug`.
 *
 * IMPORTANTE: el contador vive en un `Map` en la MEMORIA DEL PROCESO. No es
 * global ni compartido entre isolates de Cloudflare ni entre los ocho procesos
 * del VPS: con N procesos en paralelo el peor caso es N avisos por minuto en vez
 * de uno. Es suficiente para que una campaña con muchos clics no inunde el
 * buzón, y no añade estado externo (ni KV, ni Sheet) que este aviso no necesita.
 */
export const WHATSAPP_THROTTLE_MS = 60_000;

const lastNoticeAt = new Map<string, number>();

/** Clave del freno: misma clínica + misma landing (slug). */
export function whatsappThrottleKey(clinic: string, slug: string): string {
  return `${clinic.trim().toLowerCase()}:${slug.trim().toLowerCase() || "general"}`;
}

/**
 * True cuando toca avisar. Si toca, la marca de tiempo queda registrada en el
 * mismo paso (una sola decisión, sin carreras entre "consulto" y "marco").
 */
export function shouldNotifyWhatsAppClick(
  clinic: string,
  slug: string,
  now = Date.now(),
): boolean {
  const key = whatsappThrottleKey(clinic, slug);
  const previous = lastNoticeAt.get(key);
  if (previous !== undefined && now - previous < WHATSAPP_THROTTLE_MS) return false;
  lastNoticeAt.set(key, now);
  return true;
}

/** Vacía el freno en memoria (tests y arranque limpio). */
export function clearWhatsAppClickThrottle(): void {
  lastNoticeAt.clear();
}

export interface WhatsAppClickResponse {
  status: number;
  json: Record<string, unknown>;
}

export interface WhatsAppClickOptions {
  fetchFn?: typeof fetch;
  /** Reloj inyectable: el freno y la fecha del correo usan el mismo instante. */
  now?: Date;
}

/** Tope de longitud de los campos de texto que viajan al correo. */
const MAX_TEXT_LEN = 300;

/**
 * Recorta y sanea un campo de texto libre que acaba en el cuerpo del correo:
 * sin caracteres de control (nada de inyectar líneas nuevas) y con tope.
 */
function cleanText(value: unknown): string {
  if (typeof value !== "string") return "";
  // Los caracteres de control (incluidos saltos de línea) no viajan al correo.
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, MAX_TEXT_LEN);
}

/** Token seguro para los logs: sin espacios ni saltos de línea, con tope. */
function logToken(value: unknown): string {
  const clean = typeof value === "string" ? value.trim().toLowerCase() : "";
  const safe = clean.replace(/[^a-z0-9_.@-]/g, "").slice(0, 40);
  return safe || "desconocida";
}

/**
 * UTMs: sólo pares string→string no vacíos y sanitizados. Un objeto con basura
 * (números, objetos, claves raras) se descarta en vez de propagarse al correo.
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
    const key = k.trim().slice(0, 40);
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

/** Referrer: el que manda el cliente (más fiable) o la cabecera `Referer`. */
function referrerFor(payload: Record<string, unknown>, request: Request): string {
  const fromBody = cleanText(payload.referrer);
  if (fromBody.length > 0) return fromBody;
  try {
    return cleanText(request.headers.get("referer"));
  } catch {
    return "";
  }
}

/**
 * Punto de entrada compartido por los dos destinos. Nunca lanza: como mucho
 * devuelve `{ ok: false }` y escribe el motivo en el registro.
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
    // Clínica desconocida: se rechaza (nada de correos de origenes inventados)
    // y queda rastro con el valor recibido, saneado para el log.
    console.warn(`whatsapp_click_rejected:unknown_clinic:${logToken(rawClinic)}`);
    return { status: 200, json: { ok: false, error: "unknown_clinic" } };
  }

  const slug = cleanText(payload.slug) || "general";
  const landing = cleanText(payload.landing);
  const utms = cleanUtms(payload.utms);
  const referrer = referrerFor(payload, request);

  // Corrida local o e2e (`SHEETS_MOCK=1`): mismo criterio que el aviso de lead.
  // Sin esto, un dev o un e2e con la BREVO_API_KEY real le manda correos de
  // prueba a los buzones internos cada vez que alguien pulsa un botón.
  if (env.SHEETS_MOCK === "1") {
    console.warn(`whatsapp_click_notify_skipped_mock:${clinic}:${slug}`);
    return { status: 200, json: { ok: true, sent: false } };
  }

  const apiKey = env.BREVO_API_KEY;
  if (!apiKey) {
    // Sin clave no hay aviso: que quede en el registro, no en silencio.
    console.warn(`whatsapp_click_notify_skipped_no_brevo_key:${clinic}:${slug}`);
    return { status: 200, json: { ok: true, sent: false } };
  }

  // Freno DESPUÉS del chequeo de clave: sin clave no se gasta el minuto.
  if (!shouldNotifyWhatsAppClick(clinic, slug, now.getTime())) {
    return { status: 200, json: { ok: true, throttled: true } };
  }

  const fetchFn = opts.fetchFn ?? (typeof globalThis.fetch === "function" ? globalThis.fetch : undefined);
  if (!fetchFn) {
    console.warn(`whatsapp_click_notify_skipped_no_fetch:${clinic}:${slug}`);
    return { status: 200, json: { ok: true, sent: false } };
  }

  const from = env.NOTIFY_FROM?.trim() ? env.NOTIFY_FROM.trim() : DEFAULT_NOTIFY_FROM;
  try {
    const result = await sendWhatsAppClickNotification({
      fetchFn,
      apiKey,
      from,
      // SIEMPRE los buzones internos: el correo de la clínica es el de
      // pacientes y el clic no genera ningún lead que atender.
      to: DEFAULT_NOTIFY_TO,
      clinic,
      slug,
      landing,
      utms,
      referrer,
      now,
    });
    return { status: 200, json: { ok: true, sent: result.sent } };
  } catch (err) {
    // El aviso de clic NUNCA rompe nada: ni la navegación, ni el listener.
    console.warn(`whatsapp_click_notify_error:${clinic}:${slug}`, err);
    return { status: 200, json: { ok: true, sent: false } };
  }
}
