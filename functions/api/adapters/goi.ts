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
  return env[`SHEET_ID_${clinic.toUpperCase()}`];
}

/** Exact column order of the LEADS_IMPLANTES sheet tab (user-owned header). */
export const GOI_SHEET_HEADER = [
  "FECHA",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
];

export const GOI_SHEET_TAB_DEFAULT = "LEADS_IMPLANTES";

/** Row values in GOI_SHEET_HEADER order. */
export function leadRowToAppendValues(row: LeadRow, fechaISO = new Date().toISOString()): string[] {  return [
    fechaISO,
    row.horario ?? "",
    row.nombre,
    row.telefono,
    row.email ?? "",
  ];
}

// Fetch seam for tests: inject a mock so unit tests never hit real network.
export type GoFetch = FetchLike;
export function setGoiFetch(fn: FetchLike | undefined): void {
  setSheetsFetch(fn);
}
export function resetGoiFetch(): void {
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

export const goiAdapter: LeadAdapter = {
  async persistLead(row: LeadRow, env: Env): Promise<void> {
    // Explicit local/dev stub: SHEETS_MOCK=1 never touches Google.
    // Production Pages projects MUST NOT set this variable.
    if (env.SHEETS_MOCK === "1") return undefined;
    const sheetId = sheetIdFor(row.clinic, env);
    if (!sheetId) throw new Error("missing SHEET_ID_GOI");
    const sa = serviceAccountFrom(env);
    const tab = env.SHEET_TAB_GOI || GOI_SHEET_TAB_DEFAULT;
    const fetchFn = resolveSheetsFetch();
    const jwt = await createServiceAccountJwt(sa.clientEmail, sa.privateKey);
    const accessToken = await requestAccessToken(fetchFn, jwt);
    await ensureHeaderAndAppend({
      fetchFn,
      accessToken,
      sheetId,
      tab,
      header: [...GOI_SHEET_HEADER],
      row: leadRowToAppendValues(row),
    });
    return undefined;
  },
};
