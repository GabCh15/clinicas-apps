import type { Env, LeadAdapter, LeadRow } from "./base";
import { hojaDeClinica } from "../_lib/hojas";
import {
  createServiceAccountJwt,
  ensureHeaderAndAppend,
  requestAccessToken,
  resolveSheetsFetch,
  resetSheetsFetch,
  setSheetsFetch,
  type FetchLike,
} from "./sheets";

/** Max length for the CAMPAÑA column (utm_campaign, sanitized). */
export const DOCTOR_TOURON_CAMPAIGN_MAX_LENGTH = 120;

/**
 * Resolves the CAMPAÑA cell from a lead row. Pure: never throws, never
 * blocks the lead — absent/invalid utm_campaign resolves to "".
 */
export function resolveDoctorTouronCampaign(row: LeadRow): string {
  const raw = row.utms?.["utm_campaign"];
  if (typeof raw === "string" && raw.trim()) {
    return raw.trim().slice(0, DOCTOR_TOURON_CAMPAIGN_MAX_LENGTH);
  }
  // Sin UTM (tráfico directo o QR): el slug identifica la landing
  // (p. ej. jornada-impl-octubre) para no mezclar orígenes.
  const slug = typeof row.slug === "string" ? row.slug.trim() : "";
  return slug.slice(0, DOCTOR_TOURON_CAMPAIGN_MAX_LENGTH);
}

/** Exact column order of the LEADS_IMPLANTES sheet tab (user-owned header). */
export const DOCTOR_TOURON_SHEET_HEADER = [
  "FECHA ENTRADA",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
  "CAMPAÑA",
];

export const DOCTOR_TOURON_SHEET_ID_DEFAULT = "1IRZj-LwTvS5AFjEdJKo92d1biE69gysuatbtMjmrutE";

export const SHEET_TAB_DOCTOR_TOURON = "LEADS_IMPLANTES";

/**
 * Marcador estable de columnas ausentes: la fila 1 viva manda y lo que no
 * declara no se escribe, pero el alta sigue y queda la lista en el log. Nunca
 * se aborta un lead por una columna renombrada.
 */
export const DOCTOR_TOURON_LEADS_COLUMN_WARN_KEY = "doctor_touron_leads_columnas_faltantes";

/** Row values in DOCTOR_TOURON_SHEET_HEADER order. Campaign never blocks: "" when absent. */
export function leadRowToAppendValues(row: LeadRow, fechaISO = new Date().toISOString()): string[] {
  return [
    fechaISO,
    row.horario ?? "",
    row.nombre,
    row.telefono,
    row.email ?? "",
    resolveDoctorTouronCampaign(row),
  ];
}

// Fetch seam for tests: inject a mock so unit tests never hit real network.
export type GoFetch = FetchLike;
export function setDoctorTouronFetch(fn: FetchLike | undefined): void {
  setSheetsFetch(fn);
}
export function resetDoctorTouronFetch(): void {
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

/** Pestaña de ingesta bruta (atribución: UTMs + slug por lead). */
export const DOCTOR_TOURON_RAW_TAB = "LEADS";

/** Columnas de la ingesta: ID primero (igual que el resto de clínicas). */
export const DOCTOR_TOURON_RAW_HEADER = [
  "ID",
  "FECHA ENTRADA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
  "SLUG",
  "UTM_SOURCE",
  "UTM_MEDIUM",
  "UTM_CAMPAIGN",
  "UTM_CONTENT",
  "UTM_TERM",
];

/** Fila en orden DOCTOR_TOURON_RAW_HEADER. Requiere lead_id (se genera en persistLead). */
export function leadRowToTouronRawValues(row: LeadRow, fechaISO = new Date().toISOString()): string[] {
  const leadId = (row.lead_id ?? "").trim();
  if (!leadId) throw new Error("missing_lead_id");
  const utms = row.utms ?? {};
  return [
    leadId,
    fechaISO,
    row.nombre,
    row.telefono,
    row.email ?? "",
    row.slug ?? "",
    utms["utm_source"] ?? "",
    utms["utm_medium"] ?? "",
    utms["utm_campaign"] ?? "",
    utms["utm_content"] ?? "",
    utms["utm_term"] ?? "",
  ];
}

export const doctorTouronAdapter: LeadAdapter = {
  async persistLead(row: LeadRow, env: Env): Promise<void> {
    // Explicit local/dev stub: SHEETS_MOCK=1 never touches Google.
    // Production Pages projects MUST NOT set this variable.
    if (env.SHEETS_MOCK === "1") return undefined;
    // La hoja sale de la MISMA puerta que el resto (`hojaDeClinica`). El `??`
    // solo satisface al tipo: esta clínica está en `hojasPorDefecto`, así que
    // sin variable ya devuelve su constante (y la no-deriva la vigila
    // `tests/hojas-resolucion.test.ts`).
    const sheetId = hojaDeClinica("doctor-touron", env) ?? DOCTOR_TOURON_SHEET_ID_DEFAULT;
    const sa = serviceAccountFrom(env);
    const tab = SHEET_TAB_DOCTOR_TOURON;
    const fetchFn = resolveSheetsFetch();
    const jwt = await createServiceAccountJwt(sa.clientEmail, sa.privateKey);
    const accessToken = await requestAccessToken(fetchFn, jwt);
    const fechaISO = new Date().toISOString();
    // ID estable de la fila bruta (igual patrón que dentalara implantes).
    row.lead_id = crypto.randomUUID();
    await ensureHeaderAndAppend({
      fetchFn,
      accessToken,
      sheetId,
      tab,
      header: [...DOCTOR_TOURON_SHEET_HEADER],
      row: leadRowToAppendValues(row, fechaISO),
      // La hoja vive con 1100 filas formateadas: el append por tab entero
      // coloca la fila en columnas arbitrarias. Se escribe con PUT justo
      // debajo de la última fila con contenido, sin tocar el formato.
      placeAfterLastContentRow: true,
      // Ancla en NOMBRE (C): la pestaña familia arrastra filas de totales y
      // datos heredados de la plantilla (32 columnas A..AF), así que "cualquier
      // celda con contenido" no es un ancla fiable y empujaba el lead al fondo.
      // NOMBRE es obligatorio en todo lead, así que siempre queda por encima.
      anchorColumn: 3,
      // Columna ausente = aviso, nunca alta perdida.
      missingColumnsLogKey: DOCTOR_TOURON_LEADS_COLUMN_WARN_KEY,
    });
    // Dual-write a la ingesta bruta (atribución UTM + slug).
    // Sin `anchorColumn`: LEADS la escribe solo la app (sin filas de totales) y
    // el escaneo acotado al ancho declarado ya la protege de notas en columnas
    // lejanas. Fijar el ancla en A (ID) escondería filas antiguas sin ID y
    // podría escribirles encima, así que se deja el comportamiento actual.
    await ensureHeaderAndAppend({
      fetchFn,
      accessToken,
      sheetId,
      tab: DOCTOR_TOURON_RAW_TAB,
      header: [...DOCTOR_TOURON_RAW_HEADER],
      row: leadRowToTouronRawValues(row, fechaISO),
      placeAfterLastContentRow: true,
      missingColumnsLogKey: DOCTOR_TOURON_LEADS_COLUMN_WARN_KEY,
    });
    return undefined;
  },
};
