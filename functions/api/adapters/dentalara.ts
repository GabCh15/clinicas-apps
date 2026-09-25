import type { Env, LeadAdapter, LeadRow } from "./base";
import {
  applyDentalaraRowFormat,
  createServiceAccountJwt,
  ensureHeaderAndAppend,
  findRowIndexById,
  getRowValues,
  parseSheetRowFromRange,
  readDentalaraRowPattern,
  requestAccessTokenCached,
  resolveSheetsFetch,
  updateRowValues,
} from "./sheets";

export const DENTALARA_SHEET_ID_DEFAULT = "1TaTVk-G-WGbAHD_JEVXnxX68ukNaJeNFxYJN-gm9MxU";
export const DENTALARA_TAB_COMERCIAL = "LEADS_RRHH_COMERCIAL";
export const DENTALARA_TAB_TCAE = "LEADS_RRHH_TCAE";

/**
 * Headers REALES leídos del Sheet (2026-09-25, solo lectura):
 * - LEADS_RRHH_COMERCIAL: 10 cols, SIN MOTIVACION.
 * - LEADS_RRHH_TCAE: 10 cols, MANEJO único + APOYO RECEPCION + MOTIVACION.
 * El serializador debe producir EXACTAMENTE N valores para N columnas.
 */
export const DENTALARA_COMERCIAL_HEADER = [
  "ID",
  "FECHA ENTRADA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
  "AUTONOMO",
  "EXPERIENCIA EN VENTA CONSULTIVA",
  "HA CERRADO 3K O MÁS EN ALGÚN PRESUPUESTO",
  "EXPERIENCIA SECTOR DENTAL O SANITARIO",
  "EXPERIENCIA DE CIERRES",
];

/** Columnas exactas del tab TCAE (reales del Sheet). */
export const DENTALARA_TCAE_HEADER = [
  "ID",
  "FECHA ENTRADA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
  "TITULACION",
  "EXPERIENCIA",
  "MANEJO",
  "APOYO RECEPCION",
  "MOTIVACION",
];

export function resolveDentalaraTab(row: { slug?: string }): string {
  if (row.slug === "reclutamiento-tcae") return DENTALARA_TAB_TCAE;
  return DENTALARA_TAB_COMERCIAL;
}

export function dentalaraHeaderForTab(tab: string): string[] {
  return tab === DENTALARA_TAB_TCAE
    ? [...DENTALARA_TCAE_HEADER]
    : [...DENTALARA_COMERCIAL_HEADER];
}

/**
 * El tab TCAE real tiene UNA sola columna MANEJO: los 5 manejos del
 * form se combinan con etiqueta para no perder información
 * (p. ej. "RADIO:Sí\nORTO:No", un manejo por línea: con el WRAP de
 * la fila, Sheets lo muestra en varias líneas). Solo entran los no
 * vacíos, en orden fijo.
 */
export function combineDentalaraManejo(
  row: Pick<LeadRow, "manejo_radio" | "manejo_orto" | "manejo_cirugia" | "manejo_esterilizacion" | "manejo_gesden">,
): string {
  const parts: Array<[string, string | undefined]> = [
    ["RADIO", row.manejo_radio],
    ["ORTO", row.manejo_orto],
    ["CIRUGIA", row.manejo_cirugia],
    ["ESTERILIZACION", row.manejo_esterilizacion],
    ["GESDEN", row.manejo_gesden],
  ];
  return parts
    .filter(([, v]) => (v ?? "").trim().length > 0)
    .map(([label, v]) => `${label}:${(v ?? "").trim()}`)
    .join("\n");
}

/**
 * Parse inverso: reconstruye la LeadRow desde los valores leídos del
 * Sheet (para el merge del paso 2). MANEJO combinado se guarda crudo
 * en `row.manejo` (passthrough); FECHA ENTRADA no cabe en LeadRow y
 * la preserva el llamador desde el array original.
 */
export function dentalaraValuesToLeadRow(header: string[], values: string[]): LeadRow {
  const byCol = new Map(header.map((col, i) => [col, values[i] ?? ""]));
  const get = (col: string): string => byCol.get(col) ?? "";
  const tab = header.includes("TITULACION") ? DENTALARA_TAB_TCAE : DENTALARA_TAB_COMERCIAL;
  const row: LeadRow = {
    nombre: get("NOMBRE"),
    telefono: get("MÓVIL"),
    consent: true,
    clinic: "dentalara",
    utms: {},
    slug: tab === DENTALARA_TAB_TCAE ? "reclutamiento-tcae" : "reclutamiento-comercial",
    step: 2,
  };
  const leadId = get("ID").trim();
  if (leadId) row.lead_id = leadId;
  const email = get("EMAIL").trim();
  if (email) row.email = email;
  if (tab === DENTALARA_TAB_TCAE) {
    if (get("TITULACION")) row.titulacion = get("TITULACION");
    if (get("EXPERIENCIA")) row.experiencia = get("EXPERIENCIA");
    if (get("MANEJO")) row.manejo = get("MANEJO");
    if (get("APOYO RECEPCION")) row.apoyo_recepcion = get("APOYO RECEPCION");
    if (get("MOTIVACION")) row.motivacion = get("MOTIVACION");
  } else {
    if (get("AUTONOMO")) row.autonomo = get("AUTONOMO");
    if (get("EXPERIENCIA EN VENTA CONSULTIVA")) row.exp_venta = get("EXPERIENCIA EN VENTA CONSULTIVA");
    if (get("HA CERRADO 3K O MÁS EN ALGÚN PRESUPUESTO")) row.cierre_3k = get("HA CERRADO 3K O MÁS EN ALGÚN PRESUPUESTO");
    if (get("EXPERIENCIA SECTOR DENTAL O SANITARIO")) row.exp_dental = get("EXPERIENCIA SECTOR DENTAL O SANITARIO");
    if (get("EXPERIENCIA DE CIERRES")) row.exp_cierres = get("EXPERIENCIA DE CIERRES");
  }
  return row;
}

/** Valores de fila en el orden del header dado (EXACTAMENTE header.length). */
export function leadRowToDentalaraValues(
  row: LeadRow,
  header: string[],
  fechaISO = new Date().toISOString(),
): string[] {
  // Guardia contra el bug de columna A vacía: si no hay lead_id,
  // fallar en voz alta en vez de escribir una fila sin ID (el paso 2
  // localiza la fila buscándolo en la columna A).
  const leadId = (row.lead_id ?? "").trim();
  if (!leadId) throw new Error("missing_lead_id");
  const cell: Record<string, string> = {
    ID: leadId,
    "FECHA ENTRADA": fechaISO,
    NOMBRE: row.nombre,
    "MÓVIL": row.telefono,
    EMAIL: row.email ?? "",
    AUTONOMO: row.autonomo ?? "",
    "EXPERIENCIA EN VENTA CONSULTIVA": row.exp_venta ?? "",
    "HA CERRADO 3K O MÁS EN ALGÚN PRESUPUESTO": row.cierre_3k ?? "",
    "EXPERIENCIA SECTOR DENTAL O SANITARIO": row.exp_dental ?? "",
    "EXPERIENCIA DE CIERRES": row.exp_cierres ?? "",
    TITULACION: row.titulacion ?? "",
    EXPERIENCIA: row.experiencia ?? "",
    MANEJO: combineDentalaraManejo(row) || row.manejo || "",
    "APOYO RECEPCION": row.apoyo_recepcion ?? "",
    MOTIVACION: row.motivacion ?? "",
  };
  return header.map((col) => cell[col] ?? "");
}

export function generateDentalaraLeadId(): string {
  return `lead_${Date.now().toString(36)}${Math.floor(Math.random() * 1e6)
    .toString(36)
    .padStart(4, "0")}`;
}

/**
 * Formato legible best-effort de la fila recién escrita: lee el patrón
 * de una fila "buena" (GET solo-lectura) y aplica wrap WRAP + MIDDLE +
 * fuente legible vía batchUpdate. Si TODO falla (sin gid, GET/POST con
 * error), el lead IGUAL queda registrado: jamás lanza. Retorna true si
 * Google aceptó el batchUpdate, false en cualquier otro caso.
 */
async function formatDentalaraRowBestEffort(args: {
  fetchFn: (url: string, init?: RequestInit) => Promise<Response>;
  accessToken: string;
  sheetId: string;
  tab: string;
  sheetRow: number;
  headerLength: number;
}): Promise<boolean> {
  try {
    const { fetchFn, accessToken, sheetId, tab, sheetRow, headerLength } = args;
    const pattern = await readDentalaraRowPattern({ fetchFn, accessToken, sheetId, tab });
    if (pattern.sheetGid === undefined) return false;
    return await applyDentalaraRowFormat({
      fetchFn,
      accessToken,
      sheetId,
      sheetGid: pattern.sheetGid,
      sheetRow,
      headerLength,
      pattern,
    });
  } catch {
    // Best-effort: fallo cosmético, el lead ya quedó registrado.
    return false;
  }
}

/**
 * Encola la tarea de formato diferida (FUERA del camino crítico).
 *
 * El persist resuelve tras confirmar la escritura (APPEND paso 1 /
 * GET fila + UPDATE paso 2); el formateo cosmético queda encolado aquí
 * y el endpoint `src/pages/api/lead.ts` lo enchufa a `waitUntil` del
 * runtime Cloudflare cuando existe (respuesta inmediata al usuario).
 * Sin `waitUntil`, el endpoint OMITE el formateo en caliente: la fila
 * queda registrada sin formato hasta un batch posterior (documentado
 * en el endpoint). Fallo cosmético jamás rompe el persist.
 * Cola de UNA sola tarea: cada persist sobrescribe la anterior; el
 * endpoint la drena tras cada request, así que no se acumula.
 */
let pendingFormatTask: (() => Promise<boolean>) | null = null;

export function takePendingDentalaraFormatTask(): (() => Promise<boolean>) | null {
  const task = pendingFormatTask;
  pendingFormatTask = null;
  return task;
}
/** Mock en memoria keyed por tab (dev/test con SHEETS_MOCK=1). */
const dentalaraMockStore = new Map<string, LeadRow[]>();

/**
 * Dev sin credenciales → mock en memoria (mismo comportamiento que
 * SHEETS_MOCK=1 en tests). Prod con GOOGLE_SA_JSON → Sheet real.
 * Sin este fallback, dev revienta con `missing GOOGLE_SA_JSON` y el
 * form responde POST /api/lead → 500 persist_failed.
 */
export function shouldUseDentalaraMock(env: Env): boolean {
  if (env.SHEETS_MOCK === "1") return true;
  return (env.GOOGLE_SA_JSON ?? "").trim().length === 0;
}

export function getDentalaraMock(tab: string): LeadRow[] {
  return dentalaraMockStore.get(tab) ?? [];
}

export function clearDentalaraMock(): void {
  dentalaraMockStore.clear();
}

function serviceAccountFrom(env: Env): { clientEmail: string; privateKey: string } {
  const raw = env.GOOGLE_SA_JSON;
  if (!raw) throw new Error("missing GOOGLE_SA_JSON");
  let parsed: { client_email?: unknown; private_key?: unknown };
  try {
    parsed = JSON.parse(raw) as { client_email?: unknown; private_key?: unknown };
  } catch {
    throw new Error("invalid GOOGLE_SA_JSON");
  }
  if (typeof parsed.client_email !== "string" || typeof parsed.private_key !== "string") {
    throw new Error("invalid GOOGLE_SA_JSON");
  }
  return { clientEmail: parsed.client_email, privateKey: parsed.private_key.replace(/\\n/g, "\n") };
}

export const dentalaraAdapter: LeadAdapter = {
  async persistLead(row: LeadRow, env: Env): Promise<void | { mocked: true }> {
    const step = row.step ?? 1;
    const tab = resolveDentalaraTab(row);
    if (shouldUseDentalaraMock(env)) {
      const store = dentalaraMockStore.get(tab) ?? [];
      if (step === 1) {
        // El ID se genera ANTES de serializar: lo escrito en col A
        // es exactamente el lead_id devuelto al cliente ({ok, lead_id}).
        const leadId = generateDentalaraLeadId();
        row.lead_id = leadId;
        store.push(structuredClone(row));
        dentalaraMockStore.set(tab, store);
        return { mocked: true };
      }
      const idx = store.findIndex((r) => r.lead_id === row.lead_id);
      if (idx < 0) throw new Error("lead_not_found");
      dentalaraMockStore.set(
        tab,
        store.map((r, i) => (i === idx ? { ...structuredClone(r), ...structuredClone(row) } : r)),
      );
      return { mocked: true };
    }
    const sheetId = env.SHEET_ID_DENTALARA ?? DENTALARA_SHEET_ID_DEFAULT;
    const sa = serviceAccountFrom(env);
    const fetchFn = resolveSheetsFetch();
    const jwt = await createServiceAccountJwt(sa.clientEmail, sa.privateKey);
    const accessToken = await requestAccessTokenCached(fetchFn, jwt, sa.clientEmail);
    const header = dentalaraHeaderForTab(tab);
    if (step === 1) {
      // El ID se genera ANTES de serializar: lo escrito en col A (ID)
      // es exactamente el mismo lead_id devuelto al cliente.
      const leadId = generateDentalaraLeadId();
      row.lead_id = leadId;
      const values = leadRowToDentalaraValues(row, header);
      const updatedRange = await ensureHeaderAndAppend({
        fetchFn,
        accessToken,
        sheetId,
        tab,
        header,
        row: values,
      });
      // Formato legible: FUERA del camino crítico. La respuesta al
      // usuario solo espera el APPEND confirmado; el patrón GET +
      // batchUpdate va por detrás vía tarea diferida (waitUntil) o se
      // omite en caliente sin waitUntil. La resolución de la fila por
      // ID (fallback cuando Google no devuelve updatedRange) también
      // viaja dentro de la tarea para no sumar un GET al paso 1.
      const parsedRow = parseSheetRowFromRange(updatedRange);
      pendingFormatTask = () =>
        (async () => {
          const sheetRow =
            parsedRow ??
            (await findRowIndexById({ fetchFn, accessToken, sheetId, tab, leadId }).catch(() => null));
          if (!sheetRow) return false;
          return formatDentalaraRowBestEffort({
            fetchFn,
            accessToken,
            sheetId,
            tab,
            sheetRow,
            headerLength: header.length,
          });
        })();
      return undefined;
    }
    const sheetRow = await findRowIndexById({
      fetchFn,
      accessToken,
      sheetId,
      tab,
      leadId: row.lead_id ?? "",
    });
    if (!sheetRow) throw new Error("lead_not_found");
    // Merge como el mock: leer la fila existente y volcar los campos
    // nuevos encima. Así el paso 2 no blanquea nombre/tel/email ni
    // pisa la FECHA ENTRADA del paso 1.
    const oldValues = await getRowValues({
      fetchFn,
      accessToken,
      sheetId,
      tab,
      sheetRow,
      headerLength: header.length,
    });
    const oldRow = dentalaraValuesToLeadRow(header, oldValues);
    const merged: LeadRow = { ...oldRow };
    for (const [key, value] of Object.entries(row)) {
      if (value !== undefined) {
        (merged as Record<string, unknown>)[key] = value;
      }
    }
    const fechaIdx = header.indexOf("FECHA ENTRADA");
    const fechaPaso1 = (oldValues[fechaIdx] ?? "").trim();
    await updateRowValues({
      fetchFn,
      accessToken,
      sheetId,
      tab,
      sheetRow,
      headerLength: header.length,
      row: leadRowToDentalaraValues(merged, header, fechaPaso1 || new Date().toISOString()),
    });
    // Formato legible: FUERA del camino crítico. La respuesta al
    // usuario solo espera GET fila + UPDATE confirmados; el patrón GET
    // + batchUpdate va por detrás vía tarea diferida (waitUntil) o se
    // omite en caliente sin waitUntil.
    pendingFormatTask = () =>
      formatDentalaraRowBestEffort({
        fetchFn,
        accessToken,
        sheetId,
        tab,
        sheetRow,
        headerLength: header.length,
      });
    return undefined;
  },
};
