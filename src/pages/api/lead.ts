import type { APIRoute } from "astro";
import { handleLeadRequest } from "../../../functions/api/lead";
import { goiAdapter } from "../../../functions/api/adapters/goi";
import { sanchezArranzAdapter } from "../../../functions/api/adapters/sanchez-arranz";
import { dentalaraAdapter, takePendingDentalaraFormatTask } from "../../../functions/api/adapters/dentalara";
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
  // Formateo cosmético dentalara FUERA del camino crítico: la respuesta
  // al usuario solo esperó validate + escritura confirmada en Sheet.
  // Si el runtime Cloudflare expone waitUntil, el formato va por detrás
  // (fire-and-forget con catch silencioso + log); sin waitUntil se OMITE
  // en caliente y la fila queda registrada sin formato hasta un batch
  // posterior — jamás se bloquea ni se rompe la respuesta por cosmética.
  const formatTask = takePendingDentalaraFormatTask();
  if (formatTask) {
    const waitUntil = (locals as { runtime?: { waitUntil?: (p: Promise<unknown>) => void } } | undefined)
      ?.runtime?.waitUntil;
    if (typeof waitUntil === "function") {
      try {
        waitUntil.call((locals as { runtime?: unknown } | undefined)?.runtime, formatTask().catch(() => false));
      } catch (err) {
        console.warn("[lead] formato diferido descartado (waitUntil lanzó):", err instanceof Error ? err.message : err);
      }
    } else {
      console.info("[lead] formato cosmético omitido en caliente (sin waitUntil): fila registrada sin formato");
    }
  }
  return Response.json(result.json, { status: result.status });
};
