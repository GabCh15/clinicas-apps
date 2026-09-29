import type { Env } from "./adapters/base";
import {
  SANCHEZ_TAB_EDAD_TEMPRANA,
  hasSanchezMockId,
  serviceAccountFrom,
  setSanchezMockNacimiento,
} from "./adapters/sanchez-arranz";
import {
  a1Tab,
  createServiceAccountJwt,
  requestAccessToken,
  resolveCumpleTarget,
  resolveSheetsFetch,
  updateRangeValues,
} from "./adapters/sheets";

export interface PequeCumpleResponse {
  status: number;
  json: Record<string, unknown>;
}

/**
 * Identidad de fila del tab temprano: UUID pelado (?id= del redirect de
 * peques). Formato estricto del generador (newEdadTempranaId); cualquier
 * cualquier otra cosa → null (400 invalid_id). La identidad por rango
 * (?r=) se eliminó el 2026-09-29: las poquísimas filas viejas sin ID no
 * son actualizables y sus links degradan al modo legacy (localStorage,
 * sin POST) en vez de romper.
 */
export function parseEdadTempranaId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const id = value.trim();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
    ? id
    : null;
}

/**
 * Fecha ISO YYYY-MM-DD con día de calendario real (2026-02-30 → null).
 * Retorna la fecha normalizada o null si el formato no vale.
 */
export function parseFechaNacimiento(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const [y, mo, d] = v.split("-").map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
    return null;
  }
  return v;
}

/**
 * Reglas del segmento: no futura y no más vieja de 7 años (los ≤6 del
 * tab temprano cumplen como mucho 7). Comparación lexicográfica sobre
 * YYYY-MM-DD (mismo ancho, orden cronológico).
 */
export function validateFechaNacimiento(
  fecha: string,
  todayISO = new Date().toISOString().slice(0, 10),
): { ok: true } | { ok: false; error: string } {
  if (fecha > todayISO) return { ok: false, error: "fecha_nacimiento_futura" };
  const [y, mo, d] = todayISO.split("-").map(Number);
  const min = `${y - 7}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  if (fecha < min) return { ok: false, error: "fecha_nacimiento_muy_antigua" };
  return { ok: true };
}

export async function handlePequeCumpleRequest(
  body: unknown,
  env: Env,
  opts: { todayISO?: string } = {},
): Promise<PequeCumpleResponse> {
  const input = (body ?? {}) as { id?: unknown; fecha_nacimiento?: unknown };
  const leadId = parseEdadTempranaId(input.id);
  if (leadId === null) {
    return { status: 400, json: { ok: false, error: "invalid_id" } };
  }
  const fecha = parseFechaNacimiento(input.fecha_nacimiento);
  if (!fecha) {
    return { status: 400, json: { ok: false, error: "invalid_fecha_nacimiento" } };
  }
  const v = validateFechaNacimiento(fecha, opts.todayISO ?? new Date().toISOString().slice(0, 10));
  if (!v.ok) return { status: 400, json: { ok: false, error: v.error } };
  if (env.SHEETS_MOCK === "1") {
    if (!hasSanchezMockId(leadId)) {
      return { status: 400, json: { ok: false, error: "invalid_id" } };
    }
    setSanchezMockNacimiento(leadId, fecha);
    return { status: 200, json: { ok: true } };
  }
  const sheetId = env.SHEET_ID_SANCHEZ_ARRANZ;
  if (!sheetId) {
    return { status: 500, json: { ok: false, error: "missing SHEET_ID_SANCHEZ_ARRANZ" } };
  }
  try {
    const sa = serviceAccountFrom(env);
    const fetchFn = resolveSheetsFetch();
    const jwt = await createServiceAccountJwt(sa.clientEmail, sa.privateKey);
    const accessToken = await requestAccessToken(fetchFn, jwt);
    // Columnas resueltas POR NOMBRE desde la fila 1 del tab (ID y
    // FECHA NACIMIENTO exactos): reordenar/mover/agregar columnas no rompe.
    // Header sin alguna → sheets_header_mismatch (502); ID ausente → null.
    const target = await resolveCumpleTarget({
      fetchFn,
      accessToken,
      sheetId,
      tab: SANCHEZ_TAB_EDAD_TEMPRANA,
      leadId,
    });
    if (target === null) {
      return { status: 400, json: { ok: false, error: "invalid_id" } };
    }
    // Se actualiza SOLO la celda de FECHA NACIMIENTO de esa fila.
    await updateRangeValues({
      fetchFn,
      accessToken,
      sheetId,
      range: `${a1Tab(SANCHEZ_TAB_EDAD_TEMPRANA)}!${target.colLetter}${target.sheetRow}`,
      values: [[fecha]],
    });
  } catch (err) {
    const code = err instanceof Error ? err.message : "";
    if (code.startsWith("sheets_")) {
      return { status: 502, json: { ok: false, error: code } };
    }
    if (code === "missing GOOGLE_SA_JSON" || code === "invalid GOOGLE_SA_JSON") {
      return { status: 500, json: { ok: false, error: code } };
    }
    return { status: 500, json: { ok: false, error: "persist_failed" } };
  }
  return { status: 200, json: { ok: true } };
}
