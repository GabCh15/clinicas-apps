import type { LeadRow } from "../adapters/base";
import { MARCAS_CLINICA, nombreClinica, renderLeadEmail } from "./leadEmail";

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
export function resolveNotifyTo(clinic: string): string {
  const declared = CLINIC_NOTIFY_TO[clinic.trim().toLowerCase()] ?? [];
  const base = splitRecipients(DEFAULT_NOTIFY_TO);
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const email of [...declared, ...base]) {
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

// Una sola lista de emoji y código por clínica: vive con el correo, que es
// quien la usa en el asunto y en la cabecera. Dos listas se desincronizan.
const CLINIC_SUBJECT = MARCAS_CLINICA;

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
  "jornada-impl-octubre": "JIO",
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
  // Los leads de prueba no mandan correo (`sendLeadNotification` los corta
  // antes), pero la marca se mantiene para que ningún otro camino pueda
  // confundir un lead de test con uno real.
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
 *
 * Un lead de PRUEBA (`?test=1`) no manda correo: devuelve `{sent:false,
 * reason:"test"}` sin tocar Brevo y sin dejar rastro de fallo. La corrida de
 * prueba se cuenta en UN correo de resumen (`smoke/resumen.mjs`); el aviso de
 * un lead real sigue siendo uno por lead.
 */
export async function sendLeadNotification(args: NotifyArgs): Promise<NotifyResult> {
  // Antes de todo: un lead de prueba no avisa. 19 altas de test por corrida y
  // dos corridas por despliegue eran ~99 correos que nadie lee.
  if (args.row.test === true) return { sent: false, reason: "test" };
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

/* -------------------------------------------------------------------------- *
 * LEAD SIN GUARDAR: la copia de emergencia
 *
 * Cuando la hoja falla, el lead no puede desaparecer: el dueño lo recupera a
 * mano leyendo el log o el correo. Dos copias, las dos en texto copiable:
 *
 *   1. `console.error` con el marcador `LEAD_SIN_GUARDAR` y el lead completo en
 *      UNA línea de JSON (buscable en los logs de Pages: `LEAD_SIN_GUARDAR`).
 *   2. Un correo interno con asunto `⚠️ LEAD SIN GUARDAR — <clínica> — <nombre>`
 *      y cuerpo `clave: valor`, sin HTML que estorbe al copiar. Destinatarios:
 *      SOLO los internos (`DEFAULT_NOTIFY_TO`). El buzón de la clínica no
 *      recibe nada: este aviso no es un aviso de lead, es una incidencia.
 *
 * Ni el log ni el correo llevan tokens: `fbc`/`fbp` son identificadores de clic
 * de Meta y `utms` se copia solo con las cinco claves de campaña.
 * -------------------------------------------------------------------------- */

export const LEAD_SIN_GUARDAR = "LEAD_SIN_GUARDAR";

/**
 * Campos del lead que se copian, con la etiqueta que se lee en el correo.
 * Fuera a propósito: `consent` (siempre true), `test` (sale como marca aparte),
 * `utms` (solo sus claves de campaña) y `fbc`/`fbp` (tokens de clic).
 */
const CAMPOS_EMERGENCIA: Array<[keyof LeadRow, string]> = [
  ["nombre", "Nombre"],
  ["telefono", "Teléfono"],
  ["email", "Email"],
  ["hijo", "Hijo"],
  ["horario", "Horario"],
  ["edad", "Edad"],
  ["slug", "Slug"],
  ["consulta", "Consulta"],
  ["situacion", "Situación"],
  ["forma_pago", "Forma de pago"],
  ["nomina", "Nómina"],
  ["cuota_mensual", "Cuota mensual"],
  ["documento", "Documento"],
  ["clinic", "Clínica"],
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

/** Únicas claves de `utms` que se copian: atribución, nunca identificadores. */
const UTM_EMERGENCIA = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
] as const;

/** El lead en texto plano, sin consentimiento ni tokens. */
export function datosLeadSinGuardar(row: LeadRow): Record<string, string | boolean> {
  const datos: Record<string, string | boolean> = {};
  for (const [key] of CAMPOS_EMERGENCIA) {
    const valor = row[key];
    if (valor === undefined || valor === null) continue;
    const texto = String(valor).trim();
    if (texto.length === 0) continue;
    datos[String(key)] = texto;
  }
  for (const key of UTM_EMERGENCIA) {
    const valor = row.utms?.[key];
    if (typeof valor === "string" && valor.trim().length > 0) datos[key] = valor.trim();
  }
  if (row.test === true) datos.test = true;
  return datos;
}

/**
 * La línea EXACTA del log: marcador buscable y el lead en JSON de una línea.
 * Orden fijo de claves (clinic, slug, step, lead_id, datos, error).
 */
export function lineaLeadSinGuardar(row: LeadRow, clinic: string, error: string): string {
  const payload = {
    clinic: clinic.trim() || row.clinic,
    slug: row.slug ?? "",
    step: row.step ?? 1,
    lead_id: row.lead_id ?? "",
    datos: datosLeadSinGuardar(row),
    error: error || "persist_failed",
  };
  return `${LEAD_SIN_GUARDAR} ${JSON.stringify(payload)}`;
}

/** Asunto del correo interno de emergencia. */
export function asuntoLeadSinGuardar(row: LeadRow, clinic: string): string {
  const nombre = String(row.nombre ?? "").trim() || "(sin nombre)";
  return `⚠️ LEAD SIN GUARDAR — ${nombreClinica(clinic)} — ${nombre}`;
}

/** Cuerpo del correo: `clave: valor` línea por línea, todo copiable. */
export function textoLeadSinGuardar(row: LeadRow, clinic: string, error: string): string {
  const lineas: string[] = [`LEAD SIN GUARDAR · ${nombreClinica(clinic)}`, ""];
  for (const [key, label] of CAMPOS_EMERGENCIA) {
    const valor = row[key];
    if (valor === undefined || valor === null) continue;
    const texto = String(valor).trim();
    if (texto.length === 0) continue;
    lineas.push(`${label}: ${texto}`);
  }
  for (const key of UTM_EMERGENCIA) {
    const valor = row.utms?.[key];
    if (typeof valor === "string" && valor.trim().length > 0) lineas.push(`${key}: ${valor.trim()}`);
  }
  lineas.push(`Error: ${error || "persist_failed"}`);
  lineas.push(`Fecha: ${new Date().toISOString()}`);
  lineas.push("");
  lineas.push("El paciente NO está en la hoja: estos datos son la única copia del lead.");
  lineas.push("Se puede llamar al teléfono de arriba. No respondas a este correo: no le escribe al paciente.");
  lineas.push("Aviso interno: el buzón de la clínica no recibe este correo.");
  return lineas.join("\n");
}

/**
 * Copia de emergencia de un lead que NO se pudo guardar. Nunca lanza: el log se
 * escribe siempre y un fallo de Brevo se anota y se sigue (el paciente no puede
 * quedarse esperando a que el correo de emergencia funcione).
 */
export async function avisarLeadSinGuardar(
  env: Record<string, string | undefined>,
  row: LeadRow,
  clinic: string,
  error: string,
  fetchFn?: typeof fetch,
): Promise<void> {
  const codigo = error || "persist_failed";
  // 1) Log: la copia que queda pase lo que pase con el correo.
  console.error(lineaLeadSinGuardar(row, clinic, codigo));
  // 2) Correo interno. `SHEETS_MOCK=1` es corrida local/e2e: mismo criterio que
  //    el aviso normal, nunca se manda correo real desde ahí.
  if (env.SHEETS_MOCK === "1") return;
  const apiKey = env.BREVO_API_KEY;
  if (!apiKey) {
    console.warn(`lead_sin_guardar_aviso_saltado_sin_brevo_key:${clinic}`);
    return;
  }
  const fn = fetchFn ?? (typeof globalThis.fetch === "function" ? globalThis.fetch : undefined);
  if (!fn) {
    console.warn(`lead_sin_guardar_aviso_saltado_sin_fetch:${clinic}`);
    return;
  }
  try {
    // SOLO internos: `DEFAULT_NOTIFY_TO`, nunca `resolveNotifyTo` (que suma el
    // buzón de la clínica) ni una copia oculta a la clínica.
    const res = await postBrevoEmail({
      fetchFn: fn,
      apiKey,
      from: DEFAULT_NOTIFY_FROM,
      to: DEFAULT_NOTIFY_TO,
      subject: asuntoLeadSinGuardar(row, clinic),
      text: textoLeadSinGuardar(row, clinic, codigo),
    });
    if (!res.sent) console.error(`lead_sin_guardar_aviso_fallido:${clinic}:${res.reason}`);
  } catch (err) {
    const motivo = err instanceof Error ? err.message : "fetch_failed";
    console.error(`lead_sin_guardar_aviso_fallido:${clinic}:${motivo}`);
  }
}

interface BrevoEmailArgs {
  fetchFn: typeof fetch;
  apiKey: string;
  from: string;
  /** Destinos separados por coma. */
  to: string;
  subject: string;
  text: string;
  /** Cuerpo HTML opcional: si falta, el aviso va solo en texto. */
  html?: string;
}

/**
 * Cliente Brevo (SMTP API v3): un solo POST por aviso, con el mismo timeout de
 * dos capas y la misma regla de éxito (sólo 201 cuenta). Lo usa el aviso de
 * lead. El clic en WhatsApp (S22) NO pasa por aquí: se registra en la hoja de
 * la clínica porque un correo por clic agotaba el límite diario de Brevo.
 */
async function postBrevoEmail(args: BrevoEmailArgs): Promise<NotifyResult> {
  const { fetchFn, apiKey, from, to, subject, text, html } = args;
  // Destinos separados por coma (default: los dos correos de seguimiento).
  const recipients = to.split(",").map((s) => s.trim()).filter((s) => s.length > 0);
  if (recipients.length === 0) return { sent: false, reason: "no_recipients" };
  const body = JSON.stringify({
    sender: { email: from },
    to: recipients.map((email) => ({ email })),
    subject,
    textContent: text,
    // El HTML es la mejora; el texto sigue siendo el mensaje de verdad.
    ...(html ? { htmlContent: html } : {}),
  });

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
  // Asunto y texto siguen siendo los de siempre (los tests los fijan); el HTML
  // es la capa de diseño y viaja en el mismo envío.
  const html = renderLeadEmail({ clinic, row, redirect, esPrueba: row.test === true }).html;
  return postBrevoEmail({
    fetchFn,
    apiKey,
    from,
    to,
    subject: subjectFor(row, clinic),
    text: textFor(row, clinic, redirect),
    html,
  });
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
