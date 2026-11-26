import type { Env, LeadAdapter, LeadRow } from "./base";
import { isAllowedClinic } from "../../../src/config/clinic";
import { goiAdapter } from "./goi";
import { sanchezArranzAdapter } from "./sanchez-arranz";
import { dentalaraAdapter } from "./dentalara";
import { fadesAdapter } from "./fades";
import { doctorTouronAdapter } from "./doctor-touron";
import { barbaraLizaurAdapter } from "./barbara-lizaur";
import { trinidadFonollaAdapter } from "./trinidad-fonolla";
import { kpDentalAdapter } from "./kp-dental";
import { laheraDentalAdapter } from "./lahera-dental";

/**
 * The ONE adapter registry.
 *
 * This map used to live inside `src/pages/api/lead.ts`, so the Cloudflare
 * Functions side and the Astro route side could drift apart: a new clinic
 * adapter added to one of them and not the other would silently send that
 * clinic's leads to the generic adapter. Now both sides resolve through this
 * module and `tests/adapters-registry-parity.test.ts` fails if the registry and
 * the adapter modules (`functions/api/adapters/*.ts`) stop matching.
 *
 * Adding a clinic: create `adapters/<slug>.ts` exporting `<slug>Adapter`, add
 * it here, and keep `ALLOWED_CLINICS` in `src/config/clinic.ts` in sync.
 */

/**
 * Generic sheet adapter for allowed clinics without a custom adapter yet.
 * Same contract as goi: resolves `SHEET_ID_<CLINIC>` from server env only.
 */
export const genericSheetAdapter: LeadAdapter = {
  async persistLead(row: LeadRow, env: Env): Promise<void> {
    const sheetId = env[`SHEET_ID_${row.clinic.toUpperCase()}`];
    if (!sheetId) throw new Error(`missing SHEET_ID_${row.clinic.toUpperCase()}`);
    return undefined;
  },
};

export const ADAPTERS: Record<string, LeadAdapter> = {
  goi: goiAdapter,
  "sanchez-arranz": sanchezArranzAdapter,
  dentalara: dentalaraAdapter,
  fades: fadesAdapter,
  "doctor-touron": doctorTouronAdapter,
  "barbara-lizaur": barbaraLizaurAdapter,
  "trinidad-fonolla": trinidadFonollaAdapter,
  "kp-dental": kpDentalAdapter,
  "lahera-dental": laheraDentalAdapter,
};

/** Adapter for a clinic slug; `undefined` if the clinic is not allowed at all. */
export function adapterFor(clinic: string): LeadAdapter | undefined {
  if (!isAllowedClinic(clinic)) return undefined;
  return ADAPTERS[clinic] ?? genericSheetAdapter;
}
