import type { Env, LeadAdapter, LeadRow } from "./base";

function sheetIdFor(clinic: string, env: Env): string | undefined {
  return env[`SHEET_ID_${clinic.toUpperCase()}`];
}

export const goiAdapter: LeadAdapter = {
  async persistLead(row: LeadRow, env: Env): Promise<void> {
    const sheetId = sheetIdFor(row.clinic, env);
    if (!sheetId) throw new Error("missing SHEET_ID_GOI");
    // Real Sheets append happens via service-account fetch in production;
    // unit scope: resolve secret from env only, no network, no logging of PII.
    return undefined;
  },
};
