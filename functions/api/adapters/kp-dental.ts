import type { Env, LeadAdapter, LeadRow } from "./base";
import { WHATSAPP_LINK_FORMULA } from "./goi";
import {
  createServiceAccountJwt,
  ensureHeaderAndAppend,
  requestAccessToken,
  resolveSheetsFetch,
  resetSheetsFetch,
  setSheetsFetch,
  type FetchLike,
} from "./sheets";

/**
 * Ingesta de KP Dental: una sola cola, la campaña de implantes.
 *
 * La hoja es la de la clínica (S4) y su pestaña `LEADS_IMPLANTES` (gid
 * 815263753) es un clon de la cabecera de 30 columnas de GOI, así que este
 * adaptador reproduce ese contrato: el enlace de WhatsApp en el índice 9 y
 * UTM_SOURCE / UTM_MEDIUM / UTM_CAMPAIGN en 27-29.
 */

/** Variable de entorno con la planilla de la clínica (S8). Sin default: se inyecta en Pages. */
export const KP_DENTAL_SHEET_ID_ENV = "SHEET_ID_KP_DENTAL";

/** Única pestaña que escribe la landing (`/impl`). */
export const KP_DENTAL_TAB = "LEADS_IMPLANTES";

/** Max length for the UTM_CAMPAIGN column (utm_campaign, sanitized). */
export const KP_CAMPAIGN_MAX_LENGTH = 120;

/**
 * Resuelve la celda UTM_CAMPAIGN desde el lead. Puro: nunca lanza ni bloquea el
 * lead — una campaña ausente o inválida resuelve a "".
 */
export function resolveKpCampaign(row: LeadRow): string {
  const raw = row.utms?.["utm_campaign"];
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return trimmed.slice(0, KP_CAMPAIGN_MAX_LENGTH);
}

const FNV_OFFSET_64 = 0xcbf29ce484222325n;
const FNV_PRIME_64 = 0x100000001b3n;
const UINT64_MASK = 0xffffffffffffffffn;

/** FNV-1a 64-bit → 16 lowercase hex chars. Sync, dependency-free, determinista. */
function fnv1a64Hex(input: string): string {
  let hash = FNV_OFFSET_64;
  for (const ch of input) {
    hash ^= BigInt(ch.codePointAt(0) ?? 0);
    hash = (hash * FNV_PRIME_64) & UINT64_MASK;
  }
  return hash.toString(16).padStart(16, "0");
}

/**
 * ID de la fila KP (columna ID = AA), mismo criterio que el de GOI: el repo no
 * tiene un generador genérico de lead-id, así que en vez de dejar la columna
 * vacía se deriva una huella **estable y determinista** de la fila:
 * `kp-` + 16 hex de FNV-1a 64 sobre el NUL-join de (telefono, email, nombre,
 * horario, slug) con la etiqueta de versión `kp-lead-v1`. Mismo contenido ⇒
 * mismo ID (dedup de reintentos); contactos distintos ⇒ IDs distintos. No
 * depende de la fecha ni del aleatorio. El ID es opaco: el hash no expone la
 * PII en claro, pero SÍ es un hash sin sal de datos de contacto (no usar como
 * identificador de seguridad).
 *
 * Si la fila ya trae un `lead_id` explícito (mecanismo existente del repo) se
 * respeta tal cual (trim).
 */
export function resolveKpLeadId(row: LeadRow): string {
  const explicit = (row.lead_id ?? "").trim();
  if (explicit) return explicit;
  const canonical = [
    "kp-lead-v1",
    row.telefono ?? "",
    row.email ?? "",
    row.nombre ?? "",
    row.horario ?? "",
    row.slug ?? "",
  ].join("\u0000");
  return `kp-${fnv1a64Hex(canonical)}`;
}

/**
 * Cabecera EXACTA de `LEADS_IMPLANTES` en la planilla de KP Dental: las 30
 * columnas del contrato de GOI (A..AD), medido en la pestaña que la clínica
 * clonó (L2). Texto y orden literales: NO renombrar ni reordenar, y NO
 * eliminar el 4º `INTENTO DE CONTACTO #4`. `ensureHeaderAndAppend` alinea por
 * NOMBRE contra la fila 1 real, así que declarar el vocabulario completo hace
 * que ENLACE WHATSAPP (J), ID (AA), UTM_SOURCE (AB), UTM_MEDIUM (AC) y
 * UTM_CAMPAIGN (AD) caigan en su columna sin resolver posiciones por el valor.
 */
export const KP_DENTAL_SHEET_HEADER = [
  "FECHA",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  "NOMBRE",
  "TELEFONO",
  "EMAIL",
  "INTENTO DE CONTACTO #1",
  "INTENTO DE CONTACTO #2",
  "INTENTO DE CONTACTO #3",
  "INTENTO DE CONTACTO #4",
  "ENLACE WHATSAPP",
  "ENVIO WHATSAPP",
  "FECHA CITA",
  "¿AGENDADO?",
  "RECORDATORIO DE ASISTENCIA 24H",
  "RECORDATORIO DE ASISTENCIA 3H",
  "¿ACUDIÓ?",
  "¿COMPRÓ?",
  "¿COMPRÓ MÁS?",
  "OBSERVACIONES",
  "PRESUPUESTO (€)",
  "ACEPTADO (€)",
  "FACTURACIÓN (€)",
  "ESTADO",
  "OBSERVACIONES POST PRESUPUESTO",
  "ACTUALIZACIÓN SEMANAL",
  "MOTIVO DE ACTUALIZACIÓN - ESTADO DEL CLIENTE",
  "ID",
  "UTM_SOURCE",
  "UTM_MEDIUM",
  "UTM_CAMPAIGN",
];

/** Celda del enlace de WhatsApp (columna J). */
export const KP_WHATSAPP_LINK_IDX = 9;
/** Celda del ID de la fila (columna AA). */
export const KP_LEAD_ID_IDX = 26;

/**
 * Valores en orden `KP_DENTAL_SHEET_HEADER` (30 celdas A..AD).
 *
 * Solo se rellenan las columnas que la app posee: contacto/horario, el enlace
 * de WhatsApp (lo escribe la app: el append es USER_ENTERED y una fórmula
 * prefijada a mano se borraría con el lead siguiente), `ID` y la atribución.
 * El resto (intentos, recordatorios, ACUDIÓ/COMPRÓ, OBSERVACIONES,
 * PRESUPUESTO/ACEPTADO/FACTURACIÓN, ESTADO y notas) son de la clínica y van en
 * `""`. La campaña nunca bloquea: `""` si falta. El ID nunca queda vacío: ver
 * `resolveKpLeadId`.
 */
export function leadRowToAppendValues(row: LeadRow, fechaISO = new Date().toISOString()): string[] {
  return [
    fechaISO, // FECHA (A)
    row.horario ?? "", // HORARIO PARA LLAMAR / MOTIVO DE CONSULTA (B)
    row.nombre, // NOMBRE (C)
    row.telefono, // TELEFONO (D)
    row.email ?? "", // EMAIL (E)
    "", // INTENTO DE CONTACTO #1
    "", // INTENTO DE CONTACTO #2
    "", // INTENTO DE CONTACTO #3
    "", // INTENTO DE CONTACTO #4
    WHATSAPP_LINK_FORMULA, // ENLACE WHATSAPP (J, índice 9)
    "", // ENVIO WHATSAPP
    "", // FECHA CITA
    "", // ¿AGENDADO?
    "", // RECORDATORIO DE ASISTENCIA 24H
    "", // RECORDATORIO DE ASISTENCIA 3H
    "", // ¿ACUDIÓ?
    "", // ¿COMPRÓ?
    "", // ¿COMPRÓ MÁS?
    "", // OBSERVACIONES
    "", // PRESUPUESTO (€)
    "", // ACEPTADO (€)
    "", // FACTURACIÓN (€)
    "", // ESTADO
    "", // OBSERVACIONES POST PRESUPUESTO
    "", // ACTUALIZACIÓN SEMANAL
    "", // MOTIVO DE ACTUALIZACIÓN - ESTADO DEL CLIENTE
    resolveKpLeadId(row), // ID (AA, índice 26)
    row.utms?.["utm_source"] ?? "", // UTM_SOURCE (AB, índice 27)
    row.utms?.["utm_medium"] ?? "", // UTM_MEDIUM (AC, índice 28)
    resolveKpCampaign(row), // UTM_CAMPAIGN (AD, índice 29)
  ];
}

// Fetch seam for tests: inject a mock so unit tests never hit real network.
export type KpFetch = FetchLike;
export function setKpDentalFetch(fn: FetchLike | undefined): void {
  setSheetsFetch(fn);
}
export function resetKpDentalFetch(): void {
  resetSheetsFetch();
}

interface ServiceAccount {
  client_email?: unknown;
  private_key?: unknown;
}

function serviceAccountFrom(env: Env): { clientEmail: string; privateKey: string } {
  const raw = env.GOOGLE_SA_JSON;
  if (!raw) throw new Error("missing GOOGLE_SA_JSON");
  let parsed: ServiceAccount;
  try {
    parsed = JSON.parse(raw) as ServiceAccount;
  } catch {
    throw new Error("invalid GOOGLE_SA_JSON");
  }
  if (typeof parsed.client_email !== "string" || typeof parsed.private_key !== "string") {
    throw new Error("invalid GOOGLE_SA_JSON");
  }
  // SA keys stored in env often carry literal "\n" sequences — normalize to PEM newlines.
  return { clientEmail: parsed.client_email, privateKey: parsed.private_key.replace(/\\n/g, "\n") };
}

export const kpDentalAdapter: LeadAdapter = {
  async persistLead(row: LeadRow, env: Env): Promise<void> {
    // Explicit local/dev stub: SHEETS_MOCK=1 never touches Google.
    // Production Pages projects MUST NOT set this variable.
    if (env.SHEETS_MOCK === "1") return undefined;
    const sheetId = env[KP_DENTAL_SHEET_ID_ENV];
    if (!sheetId) throw new Error(`missing ${KP_DENTAL_SHEET_ID_ENV}`);
    const sa = serviceAccountFrom(env);
    const fetchFn = resolveSheetsFetch();
    const jwt = await createServiceAccountJwt(sa.clientEmail, sa.privateKey);
    const accessToken = await requestAccessToken(fetchFn, jwt);
    await ensureHeaderAndAppend({
      fetchFn,
      accessToken,
      sheetId,
      tab: KP_DENTAL_TAB,
      header: [...KP_DENTAL_SHEET_HEADER],
      row: leadRowToAppendValues(row),
      // Rango explícito `'LEADS_IMPLANTES'!A:AD` (S5): con el nombre del tab a
      // secas, Sheets detecta la "tabla" sobre toda la hoja y puede arrancar la
      // fila fuera de la columna A si hay regiones discontiguas.
      scopeAppendToDeclaredWidth: true,
    });
    return undefined;
  },
};
