import type { Env, LeadAdapter, LeadRow } from "./adapters/base";
import { validateLead, type LeadInput } from "./_lib/validate";

export interface LeadResponse {
  status: number;
  json: Record<string, unknown>;
}

const hits = new Map<string, number[]>();
const WINDOW_MS = 60_000;
const MAX_HITS = 20;

export function isRateLimited(key: string, now = Date.now()): boolean {
  const arr = (hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  arr.push(now);
  hits.set(key, arr);
  return arr.length > MAX_HITS;
}

export function clearRateLimit(): void {
  hits.clear();
}

function redirectFor(clinic: string, edad?: string, slug?: string): string {
  // CONVENCIÓN lead_ok (todas las clínicas): todo redirect hacia una ruta de
  // conversión (/gracias, /tkp-implantes, /tkp-jornada-infantil,
  // /gracias-reclutamiento) DEBE llevar `?lead_ok=1`. Esa query es la única
  // señal que PixelManager usa para disparar el evento; una ruta de
  // conversión directa sin query NO dispara a propósito (anti re-disparo en
  // recargas / visitas directas). sessionStorage queda SOLO para `lead_fired`.
  // Kids age filter: 6 or less → alternate thanks page WITHOUT conversion
  // event (Meta does not learn from these leads); 7+ → normal flow.
  // vuelta-cole gets its own page; everything else (jornada) keeps the
  // shared one. Dentalara and default intact.
  if (clinic === "sanchez-arranz" && edad === "6-o-menos") {
    return slug === "vuelta-cole" ? "/gracias-vuelta-peques" : "/gracias-peques";
  }
  if (clinic === "sanchez-arranz") return "/tkp-implantes?lead_ok=1";
  if (clinic === "dentalara") return "/gracias-reclutamiento?lead_ok=1";
  return "/gracias?lead_ok=1";
}

export async function handleLeadRequest(
  body: LeadInput,
  env: Env,
  adapter: LeadAdapter,
  opts: { ip?: string } = {},
): Promise<LeadResponse> {
  if (opts.ip && isRateLimited(opts.ip)) return { status: 429, json: { ok: false, error: "rate_limited" } };
  const v = validateLead(body);
  if (!v.ok) return { status: 400, json: { ok: false, error: v.error } };
  if (v.spam) return { status: 200, json: { ok: true, redirect: redirectFor(body.clinic, body.edad, body.slug) } };
  const row: LeadRow = v.row;
  // Errores con código útil en vez de 500 genérico:
  // - lead_not_found → 404 (paso 2 con ID desconocido)
  // - fallos upstream de Google (red, permisos, tab) → 502 con el código.
  //   Los códigos sheets_* pueden traer sufijo de diagnóstico
  //   (`sheets_append_failed:403:PERMISSION_DENIED`) — el prefijo decide.
  // - misconfig del servidor (SHEET_ID_*, GOOGLE_SA_JSON) → 500 con el código
  const isSheetsUpstream = (code: string): boolean => code.startsWith("sheets_");
  let mocked = false;
  let persistedRange: string | null = null;
  try {
    const pres = await adapter.persistLead(row, env);
    if (typeof pres === "object" && pres !== null) {
      mocked = pres.mocked === true;
      if (typeof pres.range === "string" && pres.range.length > 0) persistedRange = pres.range;
    }
  } catch (err) {
    const code = err instanceof Error ? err.message : "";
    if (code === "lead_not_found") {
      return { status: 404, json: { ok: false, error: "lead_not_found" } };
    }
    if (isSheetsUpstream(code)) {
      return { status: 502, json: { ok: false, error: code } };
    }
    if (code.startsWith("missing SHEET_ID_") || code === "missing GOOGLE_SA_JSON" || code === "invalid GOOGLE_SA_JSON") {
      return { status: 500, json: { ok: false, error: code } };
    }
    return { status: 500, json: { ok: false, error: "persist_failed" } };
  }
  // Reclutamiento dentalara en 2 pasos: paso 1 devuelve el ID para el
  // hidden+sessionStorage del form; paso 2 redirige al gracias compartido.
  // `mock: true` solo aparece cuando el adapter resolvió en memoria (dev sin
  // credenciales o SHEETS_MOCK=1): el form lo ignora, pero en DevTools deja
  // claro que NADA llegó al Sheet real (diagnóstico del "200 sin fila").
  if (body.clinic === "dentalara" && (row.step ?? 1) === 1) {
    return { status: 200, json: mocked ? { ok: true, lead_id: row.lead_id, mock: true } : { ok: true, lead_id: row.lead_id } };
  }
  // Peques (6-o-menos): el redirect lleva la identidad de fila (?r= rango
  // del append en LEADS_EDAD_TEMPRANA) para que el mini-form de cumple
  // actualice esa misma fila vía /api/peque-cumple. Sin PII en la URL:
  // el rango solo nombra tab + fila. Si el adapter no devolvió rango
  // (defensivo: el mock siempre lo devuelve), redirect sin ?r= y el
  // mini-form cae al modo legacy (localStorage + éxito, sin POST).
  const redirect = redirectFor(body.clinic, body.edad, row.slug ?? body.slug);
  const isPeques =
    body.clinic === "sanchez-arranz" &&
    body.edad === "6-o-menos" &&
    (redirect === "/gracias-peques" || redirect === "/gracias-vuelta-peques");
  if (isPeques && persistedRange) {
    return { status: 200, json: { ok: true, redirect: `${redirect}?r=${encodeURIComponent(persistedRange)}` } };
  }
  return { status: 200, json: { ok: true, redirect } };
}
