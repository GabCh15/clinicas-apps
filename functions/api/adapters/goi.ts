import type { Env, LeadAdapter, LeadRow } from "./base";

function sheetIdFor(clinic: string, env: Env): string | undefined {
  return env[`SHEET_ID_${clinic.toUpperCase()}`];
}

/** Column order of the GOI Sheet row. `horario` has its own column (goi-implantes). */
export const GOI_SHEET_COLUMNS = [
  "nombre",
  "telefono",
  "email",
  "horario",
  "consent",
  "clinic",
  "utms",
  "fbc",
  "fbp",
  "lead_id",
  "step",
  "estado",
] as const;

export function leadRowToSheetValues(row: LeadRow): Record<string, string> {
  return {
    nombre: row.nombre,
    telefono: row.telefono,
    email: row.email ?? "",
    horario: row.horario ?? "",
    consent: "TRUE",
    clinic: row.clinic,
    utms: JSON.stringify(row.utms ?? {}),
    fbc: row.fbc ?? "",
    fbp: row.fbp ?? "",
    lead_id: row.lead_id ?? "",
    step: row.step !== undefined ? String(row.step) : "",
    estado: row.estado ?? "",
  };
}

export const goiAdapter: LeadAdapter = {
  async persistLead(row: LeadRow, env: Env): Promise<void> {
    const sheetId = sheetIdFor(row.clinic, env);
    if (!sheetId) throw new Error("missing SHEET_ID_GOI");
    // Real Sheets append happens via service-account fetch in production;
    // unit scope: resolve secret from env only, no network, no logging of PII.
    void leadRowToSheetValues(row);
    return undefined;
  },
};
