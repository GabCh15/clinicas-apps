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

/**
 * Qué capas de entorno ve el handler y qué NOMBRES aporta cada una.
 * Nunca guarda valores: solo nombres, ordenados. Es lo que la sonda
 * `?diag=1` puede devolver sin filtrar secretos.
 */
export interface EnvSourceReport {
  available: boolean;
  names: string[];
}

export interface EnvSourcesReport {
  meta: EnvSourceReport;
  process: EnvSourceReport;
  runtime: EnvSourceReport;
}

export function createEnvSourcesReport(): EnvSourcesReport {
  return {
    meta: { available: false, names: [] },
    process: { available: false, names: [] },
    runtime: { available: false, names: [] },
  };
}

function serverEnv(locals: unknown, metaEnv: Record<string, unknown>, report?: EnvSourcesReport): Env {
  const runtime = (locals as { runtime?: { env?: Env } } | undefined)?.runtime;
  const out: Env = {};
  // .env file (dev) + build-time vars come through import.meta.env;
  // Astro/Vite does NOT populate process.env from .env, so read it explicitly.
  if (report) report.meta.available = true;
  for (const [k, v] of Object.entries(metaEnv)) {
    if (typeof v === "string") {
      out[k] = v;
      report?.meta.names.push(k);
    }
  }
  try {
    const procEnv = process.env;
    if (report) report.process.available = typeof procEnv === "object" && procEnv !== null;
    for (const [k, v] of Object.entries(procEnv)) {
      if (typeof v === "string" && !(k in out)) {
        out[k] = v;
        report?.process.names.push(k);
      }
    }
  } catch {
    // workerd has no process.env — fall through to runtime env
  }
  if (runtime?.env) {
    if (report) report.runtime.available = true;
    for (const [k, v] of Object.entries(runtime.env)) {
      if (typeof v === "string") {
        out[k] = v;
        report?.runtime.names.push(k);
      }
    }
  }
  return out;
}

/**
 * Sonda de diagnóstico de entorno (`?diag=1`).
 *
 * Existe porque en producción la hoja se escribe pero Brevo no ve ni un evento
 * y no hay acceso a los logs de Pages. Devuelve SOLO datos no sensibles:
 * - nombres de las variables visibles y de qué capa sale cada una;
 * - para BREVO_API_KEY, presencia y longitud del valor.
 * Nunca un valor, ni un prefijo, ni un fragmento.
 */
const DIAG_KEY = "BREVO_API_KEY";

export function isDiagRequest(request: Request): boolean {
  try {
    return new URL(request.url).searchParams.get("diag") === "1";
  } catch {
    return false;
  }
}

/**
 * `?test=1` en la URL del ENDPOINT marca el lead como prueba.
 *
 * El formulario ya manda `test` en el cuerpo cuando la query está en la URL de
 * la PÁGINA (`src/lib/lead.ts`, `buildLeadPayload`), pero un alta directa al
 * endpoint (`POST /api/lead?test=1`, la forma de probar en producción) no pasa
 * por ese cliente y el flag se perdía: el aviso salía SIN el prefijo 🧪 y se
 * entregaba al buzón de la clínica. Medido en producción el 2026-11-07.
 *
 * Misma regla que el cliente y que `?diag=1`: sólo el valor `1` activa;
 * cualquier otro valor deja el lead como normal.
 */
export function isTestRequest(request: Request): boolean {
  try {
    return new URL(request.url).searchParams.get("test") === "1";
  } catch {
    return false;
  }
}

export function diagPayload(env: Env, sources: EnvSourcesReport): Record<string, unknown> {
  const raw = env[DIAG_KEY];
  const length = typeof raw === "string" ? raw.length : 0;
  return {
    ok: true,
    diag: "lead_env",
    env_names: Object.keys(env).sort(),
    env_sources: {
      meta: { available: sources.meta.available, names: [...sources.meta.names].sort() },
      process: { available: sources.process.available, names: [...sources.process.names].sort() },
      runtime: { available: sources.runtime.available, names: [...sources.runtime.names].sort() },
    },
    // Mismo criterio que notifyLead: cadena vacía = sin clave.
    brevo_api_key: { present: length > 0, length },
  };
}

function diagResponse(locals: unknown): Response {
  const sources = createEnvSourcesReport();
  const env = serverEnv(locals, import.meta.env as Record<string, unknown>, sources);
  return Response.json(diagPayload(env, sources), { headers: { "cache-control": "no-store" } });
}

// GET solo existe para la sonda. Sin `?diag=1` devuelve exactamente lo que
// Astro responde cuando un endpoint no exporta el método (ver
// astro/dist/runtime/server/endpoint.js): 404 con cuerpo vacío.
export const GET: APIRoute = async ({ request, locals }) => {
  if (!isDiagRequest(request)) return new Response(null, { status: 404 });
  return diagResponse(locals);
};

export const POST: APIRoute = async ({ request, locals, clientAddress }) => {
  // Sonda: responde antes de leer el cuerpo, así que nunca persiste nada
  // ni depende de que el POST traiga un lead.
  if (isDiagRequest(request)) return diagResponse(locals);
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
    // El flag de prueba de la URL del endpoint entra por el MISMO camino que el
    // del cuerpo (`validateLead` → `row.test`): una sola decisión, la de
    // siempre, sobre quién recibe el aviso. `?test=1` manda sobre el cuerpo,
    // así un lead de prueba nunca puede colarse al buzón del cliente.
    isTestRequest(request) ? { ...(body as Parameters<typeof handleLeadRequest>[0]), test: true } : (body as Parameters<typeof handleLeadRequest>[0]),
    serverEnv(locals, import.meta.env as Record<string, unknown>),
    adapter,
    { ip: clientAddress },
  );
  // La escritura dentalara ya lleva valores+formato en UN solo
  // batchUpdate ("a la primera"): no hay tarea diferida que drenar.
  return Response.json(result.json, { status: result.status });
};
