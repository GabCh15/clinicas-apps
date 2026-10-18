import { describe, expect, it } from "vitest";
import { createServiceAccountJwt, requestAccessToken } from "../functions/api/adapters/sheets";
import type { ClinicPlan } from "../functions/api/_lib/sheetAdmin";
import { declaredTabs, planClinicMaterialization } from "../functions/api/_lib/sheetAdmin";
import { CLINIC_SHEETS } from "../functions/api/_lib/sheetContract";

/**
 * Live dry-run / canary against the real spreadsheets. Read-only: it never
 * writes. Off by default so `npm test` stays offline and green in CI.
 *
 *   SHEETS_LIVE=1   npx vitest run tests/sheets-dry-run.test.ts   # imprime el plan
 *   SHEETS_CANARY=1 npx vitest run tests/sheets-dry-run.test.ts   # además falla si hay deriva
 *
 * Needs `GOOGLE_SA_JSON` in the environment (see clinicas/apps/.env).
 */
const LIVE = process.env.SHEETS_LIVE === "1" || process.env.SHEETS_CANARY === "1";
const CANARY = process.env.SHEETS_CANARY === "1";

const quote = (tab: string) => `'${tab.replace(/'/g, "''")}'`;

async function accessToken(): Promise<string> {
  const raw = process.env.GOOGLE_SA_JSON;
  if (!raw) throw new Error("falta GOOGLE_SA_JSON en el entorno");
  const sa = JSON.parse(raw) as { client_email: string; private_key: string };
  const jwt = await createServiceAccountJwt(sa.client_email, sa.private_key.replace(/\\n/g, "\n"));
  const res = await requestAccessToken(fetch as never, jwt);
  return res;
}

describe.runIf(LIVE)("dry-run en vivo · declaración contra las planillas reales", () => {
  it("imprime el plan por clínica y (en modo canario) falla si hay deriva", async () => {
    const token = await accessToken();
    const auth = { authorization: `Bearer ${token}` };
    const plans: ClinicPlan[] = [];

    for (const clinic of CLINIC_SHEETS) {
      const metaRes = await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${clinic.sheetId}?fields=sheets.properties.title`,
        { headers: auth },
      );
      if (!metaRes.ok) {
        console.log(`\n### ${clinic.clinic}: sin acceso (HTTP ${metaRes.status}) — la service account no ve esta planilla`);
        continue;
      }
      const meta = (await metaRes.json()) as { sheets?: Array<{ properties?: { title?: string } }> };
      const titles = (meta.sheets ?? []).map((sheet) => sheet.properties?.title ?? "");
      const headers: Record<string, readonly string[]> = {};
      for (const declared of declaredTabs(clinic)) {
        const range = encodeURIComponent(`${quote(declared.title)}!A1:BE1`);
        const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${clinic.sheetId}/values/${range}`, {
          headers: auth,
        });
        if (!res.ok) continue;
        const json = (await res.json()) as { values?: string[][] };
        if (json.values?.[0]) headers[declared.title] = json.values[0];
      }

      const plan = planClinicMaterialization(clinic, titles, headers);
      plans.push(plan);

      console.log(`\n### ${clinic.clinic} (${clinic.sheetId.slice(0, 12)}…)`);
      for (const tab of plan.tabs) {
        const detail = [
          tab.state === "falta" ? "FALTA (crear)" : "presente",
          tab.renames.length ? `renombrar: ${tab.renames.join(", ")}` : "",
          tab.additions.length ? `agregar: ${tab.additions.join(", ")}` : "",
        ]
          .filter(Boolean)
          .join(" · ");
        console.log(`  ${tab.role === "ingesta" ? "[ingesta]" : "[cola]   "} ${tab.title.padEnd(26)} ${detail}`);
      }
      if (plan.brokenTab) console.log(`  !! el código apunta a '${plan.brokenTab}', que no existe en la planilla`);
    }

    const missing = plans.flatMap((plan) => plan.missing.map((tab) => `${plan.clinic}/${tab}`));
    const drift = plans.flatMap((plan) =>
      plan.tabs
        .filter((tab) => tab.state === "presente" && (tab.renames.length > 0 || tab.additions.length > 0))
        .map((tab) => `${plan.clinic}/${tab.title}`),
    );
    console.log(`\n=== RESUMEN: ${plans.length} planillas · ${missing.length} pestañas por crear · ${drift.length} con deriva de columnas`);
    if (missing.length) console.log(`    faltan: ${missing.join(", ")}`);
    if (drift.length) console.log(`    deriva: ${drift.join(", ")}`);

    // Sin credenciales válidas no hay nada que verificar: el dry-run no inventa.
    expect(plans.length).toBeGreaterThan(0);
    if (CANARY) {
      expect(missing, "pestañas declaradas que no existen").toEqual([]);
      expect(drift, "columnas que no coinciden con el contrato").toEqual([]);
    }
  }, 120_000);
});
