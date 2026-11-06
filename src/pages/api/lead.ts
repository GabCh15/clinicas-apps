import type { APIRoute } from "astro";
import { handleLeadRequest } from "../../../functions/api/lead";
import { goiAdapter } from "../../../functions/api/adapters/goi";
import { sanchezArranzAdapter } from "../../../functions/api/adapters/sanchez-arranz";
import { dentalaraAdapter } from "../../../functions/api/adapters/dentalara";
import { fadesAdapter } from "../../../functions/api/adapters/fades";
import { doctorTouronAdapter } from "../../../functions/api/adapters/doctor-touron";
import { barbaraLizaurAdapter } from "../../../functions/api/adapters/barbara-lizaur";
import { trinidadFonollaAdapter } from "../../../functions/api/adapters/trinidad-fonolla";
import { kpDentalAdapter } from "../../../functions/api/adapters/kp-dental";
import type { Env, LeadAdapter, LeadRow } from "../../../functions/api/adapters/base";
import { isAllowedClinic } from "../../config/clinic";

export const prerender = false;

// Generic sheet adapter for allowed clinics without a custom adapter yet.
// Same contract as goi: resolves SHEET_ID_<CLINIC> from server env only.
const genericSheetAdapter: LeadAdapter = {
  async persistLead(row: LeadRow, env: Env): Promise<void> {
    const sheetId = env[`SHEET_ID_${row.clinic.toUpperCase()}`];
    if (!sheetId) throw new Error(`missing SHEET_ID_${row.clinic.toUpperCase()}`);
    return undefined;
  },
};

const ADAPTERS: Record<string, LeadAdapter> = {
  goi: goiAdapter,
  "sanchez-arranz": sanchezArranzAdapter,
  dentalara: dentalaraAdapter,
  fades: fadesAdapter,
  "doctor-touron": doctorTouronAdapter,
  "barbara-lizaur": barbaraLizaurAdapter,
  "trinidad-fonolla": trinidadFonollaAdapter,
  "kp-dental": kpDentalAdapter,
};

export function adapterFor(clinic: string): LeadAdapter | undefined {
  if (!isAllowedClinic(clinic)) return undefined;
  return ADAPTERS[clinic] ?? genericSheetAdapter;
}

function serverEnv(locals: unknown, metaEnv: Record<string, unknown>): Env {
  const runtime = (locals as { runtime?: { env?: Env } } | undefined)?.runtime;
  const out: Env = {};
  // .env file (dev) + build-time vars come through import.meta.env;
  // Astro/Vite does NOT populate process.env from .env, so read it explicitly.
  for (const [k, v] of Object.entries(metaEnv)) {
    if (typeof v === "string") out[k] = v;
  }
  try {
    for (const [k, v] of Object.entries(process.env)) {
      if (typeof v === "string" && !(k in out)) out[k] = v;
    }
  } catch {
    // workerd has no process.env — fall through to runtime env
  }
  if (runtime?.env) {
    for (const [k, v] of Object.entries(runtime.env)) {
      if (typeof v === "string") out[k] = v;
    }
  }
  return out;
}

export const POST: APIRoute = async ({ request, locals, clientAddress }) => {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const clinic = (body as { clinic?: unknown })?.clinic;
  const adapter = typeof clinic === "string" ? adapterFor(clinic) : undefined;
  if (!adapter) {
    return Response.json({ ok: false, error: "unknown_clinic" }, { status: 400 });
  }
  const result = await handleLeadRequest(
    body as Parameters<typeof handleLeadRequest>[0],
    serverEnv(locals, import.meta.env as Record<string, unknown>),
    adapter,
    { ip: clientAddress },
  );
  // La escritura dentalara ya lleva valores+formato en UN solo
  // batchUpdate ("a la primera"): no hay tarea diferida que drenar.
  return Response.json(result.json, { status: result.status });
};
