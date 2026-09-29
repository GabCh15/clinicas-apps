import type { Env } from "./adapters/base";
import { SANCHEZ_TAB_EDAD_TEMPRANA, serviceAccountFrom, setSanchezMockNacimiento } from "./adapters/sanchez-arranz";
import {
  createServiceAccountJwt,
  requestAccessToken,
  resolveSheetsFetch,
  updateRangeValues,
} from "./adapters/sheets";

export interface PequeCumpleResponse {
  status: number;
  json: Record<string, unknown>;
}

/**
 * Identidad de fila del tab temprano: "LEADS_EDAD_TEMPRANA!A<n>:L<n>"
 * (el ?r= del redirect de peques). Retorna n (fila 1-based de la hoja)
 * o null si el formato no es ese — nunca acepta otro tab (un rango
 * ajeno no puede tocar columnas fuera del tab temprano).
 */
export function parseEdadTempranaRange(range: unknown): number | null {
  if (typeof range !== "string") return null;
  const m = /^LEADS_EDAD_TEMPRANA!A(\d+):L(\d+)$/.exec(range.trim());
  if (!m || m[1] !== m[2]) return null;
  const n = Number(m[1]);
  if (!Number.isInteger(n) || n < 2 || n > 100000) return null;
  return n;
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
  const input = (body ?? {}) as { range?: unknown; fecha_nacimiento?: unknown };
  const sheetRow = parseEdadTempranaRange(input.range);
  if (sheetRow === null) {
    return { status: 400, json: { ok: false, error: "invalid_range" } };
  }
  const fecha = parseFechaNacimiento(input.fecha_nacimiento);
  if (!fecha) {
    return { status: 400, json: { ok: false, error: "invalid_fecha_nacimiento" } };
  }
  const v = validateFechaNacimiento(fecha, opts.todayISO ?? new Date().toISOString().slice(0, 10));
  if (!v.ok) return { status: 400, json: { ok: false, error: v.error } };
  // Columna G = FECHA NACIMIENTO: se actualiza SOLO esa celda de la fila.
  const targetRange = `${SANCHEZ_TAB_EDAD_TEMPRANA}!G${sheetRow}`;
  if (env.SHEETS_MOCK === "1") {
    setSanchezMockNacimiento((input.range as string).trim(), fecha);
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
    await updateRangeValues({ fetchFn, accessToken, sheetId, range: targetRange, values: [[fecha]] });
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
