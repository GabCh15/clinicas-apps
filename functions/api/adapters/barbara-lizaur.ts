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
export const BARBARA_LIZAUR_CAMPAIGN_MAX_LENGTH = 120;

/**
 * Resolves the CAMPAÑA cell from a lead row. Pure: never throws, never
 * blocks the lead — absent/invalid utm_campaign resolves to "".
 */
export function resolveBarbaraLizaurCampaign(row: LeadRow): string {
  const raw = row.utms?.["utm_campaign"];
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return trimmed.slice(0, BARBARA_LIZAUR_CAMPAIGN_MAX_LENGTH);
}

/** Exact column order of the LEADS_IMPLANTES sheet tab (user-owned header). */
export const BARBARA_LIZAUR_SHEET_HEADER = [
  "FECHA",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
  "CAMPAÑA",
];

export const BARBARA_LIZAUR_SHEET_ID_DEFAULT = "1tRX9rQcv_PAuEDti8ulGhbRnqq0JSPW1qVld-7KXqF0";

export const SHEET_TAB_BARBARA_LIZAUR = "LEADS_IMPLANTES";

/** Row values in BARBARA_LIZAUR_SHEET_HEADER order. Campaign never blocks: "" when absent. */
export function leadRowToAppendValues(row: LeadRow, fechaISO = new Date().toISOString()): string[] {
  return [
    fechaISO,
    row.horario ?? "",
    row.nombre,
    row.telefono,
    row.email ?? "",
    resolveBarbaraLizaurCampaign(row),
  ];
}

// Fetch seam for tests: inject a mock so unit tests never hit real network.
export type GoFetch = FetchLike;
export function setBarbaraLizaurFetch(fn: FetchLike | undefined): void {
  setSheetsFetch(fn);
}
export function resetBarbaraLizaurFetch(): void {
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

export const barbaraLizaurAdapter: LeadAdapter = {
  async persistLead(row: LeadRow, env: Env): Promise<void> {
    // Explicit local/dev stub: SHEETS_MOCK=1 never touches Google.
    // Production Pages projects MUST NOT set this variable.
    if (env.SHEETS_MOCK === "1") return undefined;
    const sheetId = sheetIdFor(row.clinic, env) ?? BARBARA_LIZAUR_SHEET_ID_DEFAULT;
    const sa = serviceAccountFrom(env);
    const tab = env.SHEET_TAB_BARBARA_LIZAUR || SHEET_TAB_BARBARA_LIZAUR;
    const fetchFn = resolveSheetsFetch();
    const jwt = await createServiceAccountJwt(sa.clientEmail, sa.privateKey);
    const accessToken = await requestAccessToken(fetchFn, jwt);
    await ensureHeaderAndAppend({
      fetchFn,
      accessToken,
      sheetId,
      tab,
      header: [...BARBARA_LIZAUR_SHEET_HEADER],
      row: leadRowToAppendValues(row),
    });
    return undefined;
  },
};
