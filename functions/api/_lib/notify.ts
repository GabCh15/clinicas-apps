import type { LeadRow } from "../adapters/base";

export const BREVO_ENDPOINT = "https://api.brevo.com/v3/smtp/email";
export const NOTIFY_TIMEOUT_MS = 6000;
export const DEFAULT_NOTIFY_TO = "gabch15@hotmail.com,Seguimiento.leads@creativebrainly.com";
export const DEFAULT_NOTIFY_FROM = "lead@publiparadentistas.com";

/**
 * Destinatarios declarados POR CLÍNICA (pedido del cliente 2026-10-25): cada
 * buzón de clínica SUMA a los destinatarios actuales, así el aviso de cada
 * lead le llega también a la clínica dueña de ese lead.
 *
 * `NOTIFY_TO` es una variable GLOBAL (la misma para todas las clínicas): por eso
 * los buzones de cliente se declaran acá y NUNCA se agregan al env, que mandaría
 * los leads de todas las clínicas a los buzones de todas. Una clínica sin
 * declarar mantiene el comportamiento intacto (env, o el default del código).
 *
 * Regla vigente: lo declarado acá (más `DEFAULT_NOTIFY_TO`) SIEMPRE recibe.
 */
export const CLINIC_NOTIFY_TO: Record<string, string[]> = {
  goi: ["info@clinicadentalgoi.es"],
  "sanchez-arranz": ["info@clinicasanchezarranz.com", "alvaro@clinicasanchezarranz.com"],
  dentalara: ["dentalara@gmx.com"],
  fades: ["fades@clinicafades.com"],
  "doctor-touron": ["clinicadoctortouron@gmail.com"],
  "trinidad-fonolla": ["info@clinicatrinidadfonolla.com"],
  "barbara-lizaur": ["recepcion@clinicadentalbarbaralizaur.com", "clinica.barbara.lizaur@gmail.com"],
  // Buzón publicado por la clínica en su política de privacidad (mismo dato
  // que PRIVACY_CONTROLLERS, sin una segunda copia inventada).
  "kp-dental": ["info@kpdental.es"],
};

/** True when the trimmed, lowercased slug belongs to a recruitment landing. */
export function isRecruitmentSlug(slug?: string): boolean {
  const normalized = slug?.trim().toLowerCase() ?? "";
  return normalized.startsWith("reclutamiento");
}

function splitRecipients(raw: string): string[] {
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/**
 * Lista final de destinatarios. Orden estable: buzón de la clínica, después la
 * base del código (`DEFAULT_NOTIFY_TO`) y al final lo extra del env. El env
 * SOLO agrega: nunca quita ni reemplaza lo declarado en el código (si viene
 * incompleto, el resto de la base sigue recibiéndolo). Sin duplicados, con la
 * comparación ignorando mayúsculas y espacios.
 */
export function resolveNotifyTo(clinic: string, envValue?: string): string {
  const declared = CLINIC_NOTIFY_TO[clinic.trim().toLowerCase()] ?? [];
  const base = splitRecipients(DEFAULT_NOTIFY_TO);
  const extra = splitRecipients(envValue?.trim() ? envValue : "");
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const email of [...declared, ...base, ...extra]) {
    const key = email.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(email);
  }
  return merged.join(",");
}

export interface NotifyArgs {
  fetchFn: typeof fetch;
  apiKey: string;
  from: string;
  to: string;
  row: LeadRow;
  clinic: string;
  redirect: string;
}

export type NotifyResult = { sent: true } | { sent: false; reason: string };

const CLINIC_SUBJECT: Record<string, { emoji: string; code: string }> = {
  "sanchez-arranz": { emoji: "🔵", code: "SA" },
  goi: { emoji: "🟢", code: "GOI" },
  fades: { emoji: "🟠", code: "FA" },
  dentalara: { emoji: "🔴", code: "DE" },
  "doctor-touron": { emoji: "🟣", code: "DT" },
  "trinidad-fonolla": { emoji: "🟡", code: "TF" },
  "barbara-lizaur": { emoji: "🟤", code: "BL" },
  "kp-dental": { emoji: "⚫", code: "KP" },
};

/**
 * Emoji propio de una SEDE, por clínica y por slug. El emoji es EXACTAMENTE el
 * de la pestaña de la hoja donde cae el lead, para que el correo y la planilla
 * se lean igual de un vistazo (el mapa de pestañas vive en
 * `adapters/kp-dental.ts`, `KP_TAB_BY_SLUG`):
 *
 * - pestaña `🟩 LEADS_MORATALAZ` → 🟩 (slug `moratalaz`)
 * - pestaña `⭕ LEADS_AVASTURIAS` → ⭕ (slug `av-asturias`)
 *
 * Solo se cambia el COLOR del asunto: el código (`KP`) y el slug tal cual llega
 * (`moratalaz`, `av-asturias`) no se tocan. Un slug que no declara sede (hoy
 * `impl`, en la pestaña `LEADS_IMPLANTES`) conserva el emoji de la clínica, y
 * ninguna otra clínica consulta esta tabla.
 */
const CLINIC_SLUG_SUBJECT: Record<string, Record<string, { emoji: string }>> = {
  "kp-dental": {
    moratalaz: { emoji: "🟩" },
    "av-asturias": { emoji: "⭕" },
  },
};

const SLUG_SUBJECT: Record<string, string> = {
  "vuelta-cole": "VC",
  implantes: "IMP",
  // Las landings de KP son por sede (/moratalaz, /av-asturias) y llevan su emoji.
  impl: "IMP",
  "jornada-implantes-octubre": "JIO",
  "reclutamiento-tcae": "TCAE",
  "reclutamiento-comercial": "COM",
};

function clinicSubject(clinic: string): { emoji: string; code: string } {
  const hit = CLINIC_SUBJECT[clinic.trim().toLowerCase()];
  if (hit) return hit;
  return { emoji: "⚪", code: clinic.trim() || "general" };
}

/**
 * Emoji del asunto: el de la sede si el lead trae una y la clínica la declara;
 * si no, el emoji de la clínica (`clinicSubject`) sin tocar. La tabla de sedes
 * SOLO puede reemplazar el emoji, nunca el código ni el resto del formato.
 */
function subjectEmoji(clinic: string, slug: string | undefined, fallback: string): string {
  const bySlug = CLINIC_SLUG_SUBJECT[clinic.trim().toLowerCase()];
  const key = slug?.trim().toLowerCase() ?? "";
  if (!bySlug || key.length === 0) return fallback;
  return bySlug[key]?.emoji ?? fallback;
}

function slugSubject(slug?: string): string {
  const raw = slug?.trim() ? slug.trim() : "";
  if (!raw) return "general";
  return SLUG_SUBJECT[raw.toLowerCase()] ?? raw;
}

function subjectFor(row: LeadRow, clinic: string): string {
  const { emoji, code } = clinicSubject(clinic);
  const icon = subjectEmoji(clinic, row.slug, emoji);
  const slugCode = slugSubject(row.slug);
  const name = row.nombre?.trim() ? row.nombre.trim() : "Nuevo lead";
  // Los leads de prueba se marcan para no confundirlos con un lead real.
  const testTag = row.test ? "🧪 TEST · " : "";
  return `${testTag}${icon} ${code} · ${slugCode} — ${name}`;
}

// Una línea por campo presente del LeadRow, en este orden. `consent` se
// omite a propósito (siempre true, ruido) y `utms` va al final una por línea.
const ROW_FIELDS: Array<[keyof LeadRow, string]> = [
  ["nombre", "Nombre"],
  ["telefono", "Teléfono"],
  ["email", "Email"],
  ["hijo", "Hijo"],
  ["horario", "Horario"],
  ["edad", "Edad"],
  ["slug", "Slug"],
  ["consulta", "Consulta"],
  ["situacion", "Situación"],
  ["documento", "Documento"],
  ["clinic", "Clínica"],
  ["fbc", "fbc"],
  ["fbp", "fbp"],
  ["lead_id", "Lead ID"],
  ["step", "Paso"],
  ["estado", "Estado"],
  ["autonomo", "Autónomo"],
  ["exp_venta", "Experiencia venta"],
  ["cierre_3k", "Cierre 3k"],
  ["exp_dental", "Experiencia dental"],
  ["exp_cierres", "Experiencia cierres"],
  ["titulacion", "Titulación"],
  ["experiencia", "Experiencia"],
  ["manejo_radio", "Manejo radio"],
  ["manejo_orto", "Manejo orto"],
  ["manejo_cirugia", "Manejo cirugía"],
  ["manejo_esterilizacion", "Manejo esterilización"],
  ["manejo_gesden", "Manejo Gesden"],
  ["manejo", "Manejo"],
  ["apoyo_recepcion", "Apoyo recepción"],
  ["motivacion", "Motivación"],
];

function textFor(row: LeadRow, clinic: string, redirect: string): string {
  const lines: string[] = [];
  for (const [key, label] of ROW_FIELDS) {
    let value: unknown = row[key];
    // La clínica siempre se muestra: si la fila viniera sin ella, se usa
    // la clínica del endpoint.
    if (key === "clinic" && (typeof value !== "string" || value.trim().length === 0)) {
      value = clinic;
    }
    if (value === undefined || value === null) continue;
    const text = String(value).trim();
    if (text.length === 0) continue;
    lines.push(`${label}: ${text}`);
  }
  lines.push(`Fecha entrada: ${new Date().toISOString()}`);
  lines.push(`Destino: ${redirect}`);
  const utmEntries = Object.entries(row.utms ?? {}).filter(
    ([, v]) => typeof v === "string" && v.length > 0,
  );
  for (const [k, v] of utmEntries) lines.push(`${k}=${v}`);
  return lines.join("\n");
}

function brevoHeaders(apiKey: string): Record<string, string> {
  // OJO: Brevo autentica con el header `api-key`, NO con Bearer.
  return { "api-key": apiKey, "Content-Type": "application/json" };
}

/**
 * Código corto de error de Brevo (`unauthorized`, `invalid_parameter`…),
 * sanitizado: fuera de `[A-Za-z0-9_]`, tope 32 caracteres y NADA que parezca una
 * credencial (la clave de Brevo empieza por `xkeysib-`). El rastro de un aviso
 * caído existe para diagnosticar, no para filtrar secretos en los logs.
 */
function brevoErrorCode(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const clean = value.replace(/[^A-Za-z0-9_]/g, "");
  if (clean.length === 0 || clean.length > 32) return undefined;
  if (/key/i.test(clean)) return undefined;
  return clean;
}

/** Lee el `code` del cuerpo de error de Brevo, sin lanzar ni exigir el cuerpo. */
async function readBrevoErrorCode(res: Response): Promise<string | undefined> {
  if (typeof (res as { json?: unknown }).json !== "function") return undefined;
  try {
    const json = (await res.json()) as { code?: unknown };
    return brevoErrorCode(json?.code);
  } catch {
    return undefined;
  }
}

/**
 * Envía el aviso de lead vía Brevo (SMTP API v3). Nunca lanza: cualquier
 * fallo de red, timeout o respuesta distinta de 201 se devuelve como
 * `{sent:false, reason}`.
 * El fetch va inyectado (tests) — nunca se importa el fetch global aquí.
 *
 * Un fallo NUNCA se queda en silencio: deja un rastro con clínica y motivo en
 * los logs de Pages (`lead_notify_failed:<clínica>:<motivo>`), que es lo que
 * permitió medir el 2026-11-08 que ningún lead de KP llegaba a Brevo.
 */
export async function sendLeadNotification(args: NotifyArgs): Promise<NotifyResult> {
  const result = await deliverLeadNotification(args);
  if (!result.sent) {
    const clinic = args.clinic.trim().toLowerCase() || "desconocida";
    const recipients = args.to.split(",").map((s) => s.trim()).filter((s) => s.length > 0).length;
    console.warn(`lead_notify_failed:${clinic}:${result.reason}`, {
      slug: args.row.slug ?? "",
      recipients,
    });
  }
  return result;
}

interface BrevoEmailArgs {
  fetchFn: typeof fetch;
  apiKey: string;
  from: string;
  /** Destinos separados por coma. */
  to: string;
  subject: string;
  text: string;
}

/**
 * Cliente Brevo (SMTP API v3) COMPARTIDO: un solo POST por aviso, con el mismo
 * timeout de dos capas y la misma regla de éxito (sólo 201 cuenta). Lo usan el
 * aviso de lead y el aviso de clic en WhatsApp, así los dos se comportan igual
 * ante un 401, un timeout o un breaker de red.
 */
async function postBrevoEmail(args: BrevoEmailArgs): Promise<NotifyResult> {
  const { fetchFn, apiKey, from, to, subject, text } = args;
  // Destinos separados por coma (default: los dos correos de seguimiento).
  const recipients = to.split(",").map((s) => s.trim()).filter((s) => s.length > 0);
  if (recipients.length === 0) return { sent: false, reason: "no_recipients" };
  const body = JSON.stringify({ sender: { email: from }, to: recipients.map((email) => ({ email })), subject, textContent: text });

  // Timeout defensivo en dos capas: AbortController (el fetch real lo
  // respeta) + Promise.race (resuelve igual aunque el seam de tests ignore
  // la señal y nunca rechace).
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      try {
        controller.abort();
      } catch {
        /* seam sin AbortController: el race igual resuelve */
      }
      const err = new Error("notify_timeout");
      err.name = "TimeoutError";
      reject(err);
    }, NOTIFY_TIMEOUT_MS);
  });

  try {
    let res: Response;
    try {
      res = await Promise.race([
        fetchFn(BREVO_ENDPOINT, {
          method: "POST",
          headers: brevoHeaders(apiKey),
          body,
          signal: controller.signal,
        }),
        timeout,
      ]);
    } catch (err) {
      if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
        return { sent: false, reason: "timeout" };
      }
      // Seam de tests que no soporta `signal` en init: reintento defensivo
      // sin señal (el race de arriba sigue acotando el tiempo total).
      if (err instanceof TypeError) {
        try {
          res = await Promise.race([
            fetchFn(BREVO_ENDPOINT, {
              method: "POST",
              headers: brevoHeaders(apiKey),
              body,
            }),
            timeout,
          ]);
        } catch (err2) {
          if (err2 instanceof Error && (err2.name === "TimeoutError" || err2.name === "AbortError")) {
            return { sent: false, reason: "timeout" };
          }
          return { sent: false, reason: err2 instanceof Error ? err2.message : "fetch_failed" };
        }
      } else {
        return { sent: false, reason: err instanceof Error ? err.message : "fetch_failed" };
      }
    }
    // Brevo responde 201 Created en envío aceptado: solo eso cuenta como éxito.
    if (res!.status !== 201) {
      const code = await readBrevoErrorCode(res!);
      return { sent: false, reason: code ? `brevo_${res!.status}:${code}` : `brevo_${res!.status}` };
    }
    return { sent: true };
  } catch (err) {
    if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
      return { sent: false, reason: "timeout" };
    }
    return { sent: false, reason: err instanceof Error ? err.message : "fetch_failed" };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function deliverLeadNotification(args: NotifyArgs): Promise<NotifyResult> {
  const { fetchFn, apiKey, from, to, row, clinic, redirect } = args;
  return postBrevoEmail({
    fetchFn,
    apiKey,
    from,
    to,
    subject: subjectFor(row, clinic),
    text: textFor(row, clinic, redirect),
  });
}

/**
 * Clic en un botón de WhatsApp (S22).
 *
 * `to` NO se resuelve por clínica: el dueño pidió que estos avisos lleguen SÓLO
 * a los buzones internos, nunca al de la clínica (que es el buzón de pacientes).
 * Por eso el default es `DEFAULT_NOTIFY_TO` y `resolveNotifyTo` no se usa aquí.
 */
export interface WhatsAppClickNotifyArgs {
  fetchFn: typeof fetch;
  apiKey: string;
  from: string;
  /** Destinos separados por coma. Default: los buzones internos. */
  to?: string;
  clinic: string;
  slug?: string;
  landing?: string;
  utms?: Record<string, string>;
  referrer?: string;
  now?: Date;
}

/** Reloj de pared de Madrid, igual criterio que la fecha de la hoja de KP. */
const MADRID_CLOCK = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Madrid",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Instante → `dd/mm/aaaa hh:mm` en hora de Madrid (nunca UTC). */
export function formatMadridDateTime(instant: Date): string {
  if (Number.isNaN(instant.getTime())) return "";
  const parts: Record<string, string> = {};
  for (const part of MADRID_CLOCK.formatToParts(instant)) parts[part.type] = part.value;
  return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}`;
}

/**
 * Asunto del aviso de clic: `📱 WhatsApp · <CLÍNICA> · <slug>`.
 * La parte de la clínica reutiliza el emoji y el código que ya usan los leads
 * (`subjectFor`), incluido el emoji de sede de KP: el correo se lee igual de un
 * vistazo que el del lead. El slug viaja tal cual llega (sin traducir).
 */
export function whatsappClickSubjectFor(clinic: string, slug?: string): string {
  const { emoji, code } = clinicSubject(clinic);
  const icon = subjectEmoji(clinic, slug, emoji);
  const landing = slug?.trim() ? slug.trim() : "general";
  return `📱 WhatsApp · ${icon} ${code} · ${landing}`;
}

/**
 * Cuerpo del aviso. Sin datos personales A PROPÓSITO: el clic no pasa por
 * ningún formulario, así que no hay nombre, teléfono ni email que mostrar (y
 * nada se inventa). Sólo el contexto del clic: cuándo, dónde y con qué UTMs.
 */
export function whatsappClickTextFor(args: {
  clinic: string;
  slug?: string;
  landing?: string;
  utms?: Record<string, string>;
  referrer?: string;
  now?: Date;
}): string {
  const lines: string[] = ["Clic en un botón de WhatsApp (sin datos de contacto).", ""];
  lines.push(`Fecha: ${formatMadridDateTime(args.now ?? new Date())} (Madrid)`);
  lines.push(`Clínica: ${args.clinic}`);
  // "Landing" es la URL de la página donde estaba el botón; si el cliente no
  // la mandó, queda el slug del asunto. Nunca una línea vacía.
  const landing = args.landing?.trim() || args.slug?.trim() || "general";
  lines.push(`Landing: ${landing}`);
  for (const [k, v] of Object.entries(args.utms ?? {})) {
    if (typeof v === "string" && v.length > 0) lines.push(`${k}=${v}`);
  }
  const referrer = args.referrer?.trim();
  lines.push(`Referrer: ${referrer ? referrer : "(directo)"}`);
  return lines.join("\n");
}

/**
 * Envía el aviso de clic en WhatsApp por el MISMO cliente Brevo que los leads.
 * Nunca lanza: sin destinatarios, timeout, red o un status distinto de 201 se
 * devuelve `{sent:false, reason}` y se deja rastro en los logs del proceso
 * (`whatsapp_notify_failed:<clínica>:<slug>:<motivo>`).
 */
export async function sendWhatsAppClickNotification(
  args: WhatsAppClickNotifyArgs,
): Promise<NotifyResult> {
  const clinic = args.clinic.trim().toLowerCase() || "desconocida";
  const slug = args.slug?.trim() || "general";
  const result = await postBrevoEmail({
    fetchFn: args.fetchFn,
    apiKey: args.apiKey,
    from: args.from,
    to: args.to ?? DEFAULT_NOTIFY_TO,
    subject: whatsappClickSubjectFor(clinic, args.slug),
    text: whatsappClickTextFor({ ...args, clinic: args.clinic }),
  });
  if (!result.sent) console.warn(`whatsapp_notify_failed:${clinic}:${slug}:${result.reason}`);
  return result;
}
