import { appendIngesta } from "../_lib/ingestaCanonica";
import type { Env, LeadAdapter, LeadRow } from "./base";
import {
  createServiceAccountJwt,
  ensureHeaderAndAppend,
  requestAccessToken,
  resolveSheetsFetch,
  resetSheetsFetch,
  setSheetsFetch,
  type FetchLike,
} from "./sheets";

function sheetIdFor(clinic: string, env: Env): string | undefined {
  return env[`SHEET_ID_${clinic.toUpperCase().replace(/-/g, "_")}`];
}

/** Max length for the CAMPAÑA column (utm_campaign, sanitized). */
export const TRINIDAD_FONOLLA_CAMPAIGN_MAX_LENGTH = 120;

/**
 * Resolves the CAMPAÑA cell from a lead row. Pure: never throws, never
 * blocks the lead — absent/invalid utm_campaign resolves to "".
 */
export function resolveTrinidadFonollaCampaign(row: LeadRow): string {
  const raw = row.utms?.["utm_campaign"];
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return trimmed.slice(0, TRINIDAD_FONOLLA_CAMPAIGN_MAX_LENGTH);
}

/**
 * Prefijo de identidad de la pestaña de campaña: EXACTAMENTE las columnas que
 * existen al principio de la fila 1 viva. Desde `CONTACTO WHATSAPP` la pestaña
 * es del dueño (intentos, envío de WhatsApp): la app no escribe ahí.
 *
 * Trinidad Fonolla solo hace ortodoncia, así que su pestaña de campaña es la de
 * ortodoncia. Antes apuntaba a `LEADS_IMPLANTES`, una pestaña que no existe: la
 * escritura fallaba con INVALID_ARGUMENT y el lead se perdía.
 */
export const TRINIDAD_FONOLLA_SHEET_HEADER = [
  "FECHA ENTRADA",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
];

export const TRINIDAD_FONOLLA_SHEET_ID_DEFAULT = "1gT3nlqZLoDv6EAYUodox14E0g5_2K_yjNIStCtXfc5Y";

export const SHEET_TAB_TRINIDAD_FONOLLA = "LEADS_OR_CP";

/** Valores en el orden de TRINIDAD_FONOLLA_SHEET_HEADER. La campaña no va aquí: vive como UTM_CAMPAIGN en `LEADS`. */
export function leadRowToAppendValues(row: LeadRow, fechaISO = new Date().toISOString()): string[] {
  return [
    fechaISO,
    // Esta campaña pregunta el nombre y la edad del adolescente en vez de la franja de llamada.
    row.slug === "vuelta-cole" ? (row.hijo ?? "") : (row.horario ?? ""),
    row.nombre,
    row.telefono,
    row.email ?? "",
  ];
}

// Fetch seam for tests: inject a mock so unit tests never hit real network.
export type GoFetch = FetchLike;
export function setTrinidadFonollaFetch(fn: FetchLike | undefined): void {
  setSheetsFetch(fn);
}
export function resetTrinidadFonollaFetch(): void {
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

export const trinidadFonollaAdapter: LeadAdapter = {
  async persistLead(row: LeadRow, env: Env): Promise<void> {
    // Explicit local/dev stub: SHEETS_MOCK=1 never touches Google.
    // Production Pages projects MUST NOT set this variable.
    if (env.SHEETS_MOCK === "1") return undefined;
    const sheetId = TRINIDAD_FONOLLA_SHEET_ID_DEFAULT;
    const sa = serviceAccountFrom(env);
    const tab = SHEET_TAB_TRINIDAD_FONOLLA;
    const fetchFn = resolveSheetsFetch();
    const jwt = await createServiceAccountJwt(sa.clientEmail, sa.privateKey);
    const accessToken = await requestAccessToken(fetchFn, jwt);
    // MISMA fecha en la cola y en la consolidada.
    const fechaISO = new Date().toISOString();
    await ensureHeaderAndAppend({
      fetchFn,
      accessToken,
      sheetId,
      tab,
      header: [...TRINIDAD_FONOLLA_SHEET_HEADER],
      row: leadRowToAppendValues(row, fechaISO),
    });
    // Escritura doble best-effort a la consolidada `LEADS`: la pestaña de la
    // clínica YA está escrita, así que un fallo aquí se registra y NUNCA pierde
    // el lead ni devuelve error al paciente.
    try {
      await appendIngesta({
        fetchFn,
        accessToken,
        sheetId,
        tab: "LEADS",
        row,
        fechaISO,
        prefijo: "tf",
      });
    } catch (err) {
      console.warn("trinidad_fonolla_leads_ingesta_error", err);
    }
    return undefined;
  },
};
