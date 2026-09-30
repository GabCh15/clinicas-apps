import type { Env, LeadAdapter, LeadRow } from "./base";
import {
  appendDentalaraRowWithFormat,
  createServiceAccountJwt,
  ensureHeaderAndAppend,
  findRowIndexById,
  getRowValues,
  requestAccessTokenCached,
  resolveDentalaraSheetGid,
  resolveSheetsFetch,
  updateDentalaraRowWithFormat,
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

/**
 * ID estable de la fila (col A de los tabs RRHH): UUID pelado, MISMO
 * cálculo que `newEdadTempranaId` de sanchez-arranz (vuelta-cole/peques).
 * Opaco (sin PII ni timestamp): el paso 2 lo devuelve tal cual para
 * localizar la fila con match exacto en columna A.
 */
export function generateDentalaraLeadId(): string {
  return crypto.randomUUID();
}

/** Pestaña bruta: los leads completados (paso 2) duplican aquí la fila. Siempre literal "LEADS". */
export const DENTALARA_RAW_TAB = "LEADS";

/**
 * Exact column order of the LEADS raw tab (10 columnas): contacto +
 * slug + UTMs de los anuncios (query params utm_source, utm_medium,
 * utm_campaign={{campaign.id}}, utm_content={{ad.id}}, utm_term={{adset.id}}).
 */
export const DENTALARA_RAW_HEADER = [
  "FECHA ENTRADA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
  "SLUG",
  "UTM_SOURCE",
  "UTM_MEDIUM",
  "UTM_CAMPAIGN",
  "UTM_CONTENT",
  "UTM_TERM",
];

/** Row values in DENTALARA_RAW_HEADER order. */
export function leadRowToDentalaraRawValues(row: LeadRow, fechaISO = new Date().toISOString()): string[] {
  const utms = row.utms ?? {};
  return [
    fechaISO,
    row.nombre,
    row.telefono,
    row.email ?? "",
    row.slug ?? "",
    utms["utm_source"] ?? "",
    utms["utm_medium"] ?? "",
    utms["utm_campaign"] ?? "",
    utms["utm_content"] ?? "",
    utms["utm_term"] ?? "",
  ];
}

/**
 * Escritura con formato "a la primera": UN solo spreadsheets.batchUpdate
 * por persist, con valores Y formato embebidos (ver sheets.ts). Sin tarea
 * diferida, sin waitUntil, sin GET de patrón en caliente: la fila nace
 * formateada en la misma llamada que la escribe.
 */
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
      // Unión de UTMs: el paso 2 reenvía la query actual, pero si la URL
      // perdió los params, se conservan los del paso 1 (atribución intacta).
      const mergedMock: LeadRow = {
        ...structuredClone(store[idx]),
        ...structuredClone(row),
        utms: { ...(store[idx].utms ?? {}), ...(row.utms ?? {}) },
      };
      dentalaraMockStore.set(
        tab,
        store.map((r, i) => (i === idx ? mergedMock : r)),
      );
      // Dual-write como sanchez (familia + LEADS bruta): solo paso 2
      // (lead completado). El paso 1 no toca LEADS.
      const rawMock = dentalaraMockStore.get(DENTALARA_RAW_TAB) ?? [];
      rawMock.push(structuredClone(mergedMock));
      dentalaraMockStore.set(DENTALARA_RAW_TAB, rawMock);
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
      // UNA sola llamada batchUpdate (AppendCells): valores + formato
      // juntos, fila formateada "a la primera". Los tabs de prod ya
      // traen su header de 10 columnas: no hay bootstrap de header
      // (tradeoff documentado por la escritura en una sola llamada).
      const leadId = generateDentalaraLeadId();
      row.lead_id = leadId;
      const values = leadRowToDentalaraValues(row, header);
      const sheetGid = await resolveDentalaraSheetGid({ fetchFn, accessToken, sheetId, tab });
      await appendDentalaraRowWithFormat({ fetchFn, accessToken, sheetId, sheetGid, row: values });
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
    // Unión de UTMs (ver mock): los tabs RRHH no guardan UTMs, así que
    // oldRow.utms siempre es {} en real; manda lo que reenvíe el paso 2.
    merged.utms = { ...(oldRow.utms ?? {}), ...(row.utms ?? {}) };
    const fechaIdx = header.indexOf("FECHA ENTRADA");
    const fechaPaso1 = (oldValues[fechaIdx] ?? "").trim() || new Date().toISOString();
    // UNA sola llamada batchUpdate (UpdateCells): valores mergeados +
    // formato embebido sobre el rango exacto de la fila. Fallo de la
    // llamada → error útil (el formato viaja dentro de la escritura).
    const sheetGid = await resolveDentalaraSheetGid({ fetchFn, accessToken, sheetId, tab });
    await updateDentalaraRowWithFormat({
      fetchFn,
      accessToken,
      sheetId,
      sheetGid,
      sheetRow,
      headerLength: header.length,
      row: leadRowToDentalaraValues(merged, header, fechaPaso1),
    });
    // Fila bruta en LEADS con la MISMA fecha del paso 1 (igual que
    // sanchez familia+bruta; el override de tab no aplica: siempre
    // literal "LEADS"). ensureHeaderAndAppend solo escribe el header si
    // el tab está vacío, nunca lo fuerza. Si falla, el error se propaga
    // igual que la familia.
    await ensureHeaderAndAppend({
      fetchFn,
      accessToken,
      sheetId,
      tab: DENTALARA_RAW_TAB,
      header: [...DENTALARA_RAW_HEADER],
      row: leadRowToDentalaraRawValues(merged, fechaPaso1),
    });
    return undefined;
  },
};
