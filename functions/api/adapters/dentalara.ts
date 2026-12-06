import type { Env, LeadAdapter, LeadRow } from "./base";
import { DENTALARA_SHARED_SLUGS } from "../../../src/config/clinic";
import {
  a1Tab,
  appendDentalaraRowWithFormat,
  appendValuesRow,
  createServiceAccountJwt,
  ensureHeaderAndAppend,
  findRowIndexById,
  getRowValues,
  getTabHeaderRow,
  prependIdColumnAndWriteHeader,
  requestAccessTokenCached,
  resolveDentalaraSheetGid,
  resolveSheetsFetch,
  toColLetters,
  updateDentalaraRowWithFormat,
  updateRangeValues,
  type FetchLike,
} from "./sheets";

export const DENTALARA_SHEET_ID_DEFAULT = "1TaTVk-G-WGbAHD_JEVXnxX68ukNaJeNFxYJN-gm9MxU";
export const DENTALARA_TAB_COMERCIAL = "LEADS_RRHH_COMERCIAL";
export const DENTALARA_TAB_TCAE = "LEADS_RRHH_TCAE";
/**
 * Cola de la landing de implantes (`/implantes`). La pestaña la crea y la
 * trabaja la clínica a mano: 24 columnas = prefijo canónico de identidad (las
 * 5 de abajo) + el bloque de trabajo copiado de `LEADS_CAMPAÑA XX`.
 */
export const DENTALARA_TAB_IMPLANTES = "LEADS_IMPLANTES";

/**
 * Prefijo de identidad que la app ESCRIBE en `LEADS_IMPLANTES`. Declara SOLO
 * estas 5 columnas a propósito: el resto de la fila es trabajo de la clínica
 * (intentos de llamada, cita, presupuesto…).
 */
export const DENTALARA_IMPLANTES_HEADER = [
  "FECHA ENTRADA",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
];

/**
 * Slugs dentalara que cierran en la landing de implantes (flujo de UN paso:
 * `POST /api/lead` → 200 con `redirect`, igual que el resto de clínicas).
 * El reclutamiento NO está aquí: sigue siendo 2 pasos y su propia cola.
 *
 * Se DERIVA de `DENTALARA_SHARED_SLUGS` (`src/config/clinic.ts`) para que el slug
 * tenga una sola declaración: la allowlist de rutas y el destino en la hoja no
 * pueden desincronizarse. Hoy todo slug compartido de dentalara es la landing
 * de implantes; si algún día uno no lo fuera, el test de contrato de
 * `tests/dentalara-implantes.test.ts` obliga a decidirlo explícitamente.
 */
export const DENTALARA_IMPLANTES_SLUGS = DENTALARA_SHARED_SLUGS;

export function isDentalaraImplantesSlug(slug?: string | null): boolean {
  return typeof slug === "string" && (DENTALARA_IMPLANTES_SLUGS as readonly string[]).includes(slug);
}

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
  // Implantes va a SU cola: antes caía en la de reclutamiento (ver L2 del ODD).
  if (isDentalaraImplantesSlug(row.slug)) return DENTALARA_TAB_IMPLANTES;
  return DENTALARA_TAB_COMERCIAL;
}

export function dentalaraHeaderForTab(tab: string): string[] {
  if (tab === DENTALARA_TAB_TCAE) return [...DENTALARA_TCAE_HEADER];
  if (tab === DENTALARA_TAB_IMPLANTES) return [...DENTALARA_IMPLANTES_HEADER];
  return [...DENTALARA_COMERCIAL_HEADER];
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
 * Fila de la cola de implantes en el orden del prefijo declarado. NO lleva ID:
 * el prefijo de la pestaña no tiene columna ID (el ID vive en la ingesta
 * `LEADS`, que es la que sostiene el dual-write).
 */
export function leadRowToDentalaraImplantesValues(
  row: LeadRow,
  fechaISO = new Date().toISOString(),
): string[] {
  const cell: Record<string, string> = {
    "FECHA ENTRADA": fechaISO,
    "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA": row.consulta ?? "",
    NOMBRE: row.nombre,
    "MÓVIL": row.telefono,
    EMAIL: row.email ?? "",
  };
  return DENTALARA_IMPLANTES_HEADER.map((col) => cell[col] ?? "");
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

/**
 * Marcador estable de columnas ausentes en la pestaña bruta `LEADS`.
 *
 * Regla de la casa: perder una columna de atribución es malo, abortar el alta y
 * perder el paciente es peor. `LEADS` es la pestaña técnica de la app, así que
 * siempre hay alguna columna donde escribir (RRHH se escribe antes, por su
 * nombre); solo una cabecera vacía se rechaza, porque no hay dónde escribir.
 */
export const DENTALARA_LEADS_COLUMN_WARN_KEY = "dentalara_leads_columnas_faltantes";

/** Pestaña bruta: los leads completados (paso 2) duplican aquí la fila. Siempre literal "LEADS". */
export const DENTALARA_RAW_TAB = "LEADS";

/**
 * Exact column order of the LEADS raw tab (11 columnas, ID primera):
 * el paso 1 crea la fila (ID + fecha + lo disponible, resto vacío) y el
 * paso 2 la ACTUALIZA por ID en vez de appendear (invariante: col A ===
 * lead_id, mismo patrón que los tabs RRHH). Contacto + slug + UTMs de
 * los anuncios (query params utm_source, utm_medium,
 * utm_campaign={{campaign.id}}, utm_content={{ad.id}}, utm_term={{adset.id}}).
 */
export const DENTALARA_RAW_HEADER = [
  "ID",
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

/**
 * Header legacy del tab LEADS (era c72db28: 10 columnas SIN ID, solo el
 * paso 2 hacía append). Se conserva para DETECTAR el tab sin migrar y
 * migrarlo (insertar columna A vacía + escribir el header canónico) en
 * vez de extenderlo por el final — extenderlo dejaría el ID en la col K
 * y rompería el invariante col A === lead_id.
 */
export const DENTALARA_RAW_HEADER_LEGACY = [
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

/** ¿El header vivo es el legacy de 10 columnas sin ID? (comparación exacta). */
export function isLegacyDentalaraRawHeader(live: string[]): boolean {
  return (
    live.length === DENTALARA_RAW_HEADER_LEGACY.length &&
    DENTALARA_RAW_HEADER_LEGACY.every((col, i) => live[i] === col)
  );
}

/** Row values in DENTALARA_RAW_HEADER order (ID primero, 11 valores). */
export function leadRowToDentalaraRawValues(row: LeadRow, fechaISO = new Date().toISOString()): string[] {
  // Misma guardia que el serializador RRHH: sin lead_id no hay update
  // posible en el paso 2 (el lookup es por col A), así que fallar en voz
  // alta en vez de escribir una fila huérfana.
  const leadId = (row.lead_id ?? "").trim();
  if (!leadId) throw new Error("missing_lead_id");
  const utms = row.utms ?? {};
  return [
    leadId,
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

interface RawWriteCtx {
  fetchFn: FetchLike;
  accessToken: string;
  sheetId: string;
}

/**
 * Deja el tab LEADS listo para escribir con ID primera y devuelve el
 * header vivo a usar para alinear la fila:
 * - Tab vacío → PUT del header canónico (nunca se fuerza sobre datos).
 * - Header legacy exacto (10 cols sin ID) → migración en 1 batchUpdate
 *   (insertar col A vacía + header canónico). Filas legacy: ID "" (se
 *   ignoran en lookups: "" nunca matchea un UUID) y resto intacto bajo
 *   su columna. Es la compatibilidad con lo ya desplegado.
 * - Header con ID primera → se respeta tal cual (alineación por nombre).
 * - Cualquier otro layout sin ID → se DEGRADA: se escriben las columnas que la
 *   fila 1 viva declare (por nombre) y se avisa con
 *   `dentalara_leads_columnas_faltantes`. Antes se lanzaba
 *   `sheets_header_mismatch`, pero entonces el paciente veía «Ups, no hemos
 *   podido enviar tus datos» con la fila de RRHH ya escrita: el lead se perdía
 *   a la vista. Perder el ID de la fila bruta es malo; perder el alta es peor.
 */
async function ensureDentalaraRawReady(ctx: RawWriteCtx): Promise<string[]> {
  const live = await getTabHeaderRow({ ...ctx, tab: DENTALARA_RAW_TAB });
  if (live.length === 0) {
    await updateRangeValues({
      ...ctx,
      range: `${a1Tab(DENTALARA_RAW_TAB)}!A1:${toColLetters(DENTALARA_RAW_HEADER.length)}1`,
      values: [[...DENTALARA_RAW_HEADER]],
    });
    return [...DENTALARA_RAW_HEADER];
  }
  if (isLegacyDentalaraRawHeader(live)) {
    const sheetGid = await resolveDentalaraSheetGid({ ...ctx, tab: DENTALARA_RAW_TAB });
    await prependIdColumnAndWriteHeader({ ...ctx, sheetGid, header: [...DENTALARA_RAW_HEADER] });
    return [...DENTALARA_RAW_HEADER];
  }
  const missing = DENTALARA_RAW_HEADER.filter((name) => !live.includes(name));
  if (missing.length > 0) {
    // Un nombre que falta no tira el alta: se escribe lo que la hoja declara y
    // queda el aviso. Nunca se inventa una posición para lo que no está.
    console.warn(DENTALARA_LEADS_COLUMN_WARN_KEY, missing);
  }
  return live;
}

/**
 * Alineación por NOMBRE contra el header vivo (misma regla que
 * ensureHeaderAndAppend): cada valor bajo su nombre exacto, columnas
 * vivas desconocidas → "". Con `extender` (header con ID primera) las
 * esperadas ausentes se appendean al final y el header se extiende con PUT;
 * sin `extender` (layout degradado, sin ID primera) los valores sin columna se
 * descartan: aquí no se adivina dónde van.
 */
function alignDentalaraRawRow(
  live: string[],
  row11: string[],
  extender: boolean,
): { outRow: string[]; extended: string[] | null } {
  const byName = new Map(DENTALARA_RAW_HEADER.map((name, i) => [name, row11[i] ?? ""]));
  const outRow = live.map((col) => (byName.has(col) ? byName.get(col)! : ""));
  const missing = DENTALARA_RAW_HEADER.filter((name) => !live.includes(name));
  if (missing.length === 0 || !extender) return { outRow, extended: null };
  return {
    outRow: [...outRow, ...missing.map((name) => byName.get(name)!)],
    extended: [...live, ...missing],
  };
}

async function putDentalaraRawHeader(ctx: RawWriteCtx, header: string[]): Promise<void> {
  await updateRangeValues({
    ...ctx,
    range: `${a1Tab(DENTALARA_RAW_TAB)}!A1:${toColLetters(header.length)}1`,
    values: [header],
  });
}

/** Append crudo a LEADS (paso 1, y fallback del paso 2 si la fila falta). */
async function appendDentalaraRaw(ctx: RawWriteCtx, row11: string[]): Promise<void> {
  const live = await ensureDentalaraRawReady(ctx);
  // Solo se extiende la fila 1 cuando el layout vivo es el esperado (ID
  // primera): en un layout degradado, lo que no tiene columna se descarta.
  const { outRow, extended } = alignDentalaraRawRow(live, row11, live[0] === "ID");
  if (extended) await putDentalaraRawHeader(ctx, extended);
  await appendValuesRow({ ...ctx, tab: DENTALARA_RAW_TAB, row: outRow });
}

/**
 * Update crudo por ID (paso 2): busca la fila del paso 1 en la columna
 * ID (resuelta por nombre, no se asume col A) y la reescribe alineada al
 * header vivo. Si la fila no existe (p. ej. lead cuyo paso 1 es previo al
 * dual-write en dos pasos) → append de fallback (sin duplicar: solo
 * cuando el lookup no encontró nada). Retorna true si actualizó.
 */
async function updateDentalaraRawById(
  ctx: RawWriteCtx,
  leadId: string,
  row11: string[],
): Promise<boolean> {
  const live = await ensureDentalaraRawReady(ctx);
  const idIdx = live.indexOf("ID");
  if (idIdx < 0) {
    // Sin columna ID no hay forma de localizar la fila del paso 1: se completa
    // con el append de fallback (el aviso de la columna ausente ya está en el
    // log desde `ensureDentalaraRawReady`).
    await appendDentalaraRaw(ctx, row11);
    return false;
  }
  const sheetRow = await findRowIndexById({
    ...ctx,
    tab: DENTALARA_RAW_TAB,
    leadId,
    idColumn: toColLetters(idIdx + 1),
  });
  if (sheetRow === null) {
    await appendDentalaraRaw(ctx, row11);
    return false;
  }
  const { outRow, extended } = alignDentalaraRawRow(live, row11, true);
  const fullHeader = extended ?? live;
  if (extended) await putDentalaraRawHeader(ctx, extended);
  await updateRangeValues({
    ...ctx,
    range: `${a1Tab(DENTALARA_RAW_TAB)}!A${sheetRow}:${toColLetters(fullHeader.length)}${sheetRow}`,
    values: [outRow],
  });
  return true;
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

/**
 * Landing de implantes: UN solo paso (sin `lead_id` de ida y vuelta).
 *
 * - Cola `LEADS_IMPLANTES` alineada por NOMBRE contra la fila 1 viva con
 *   `missingColumnPolicy: "declared-position"`: la pestaña la trabaja la
 *   clínica a mano, así que la app NUNCA reescribe ni extiende su header (un
 *   nombre con otro tecleo cae en su columna declarada y la fila 1 queda
 *   intacta). Si la pestaña está completamente vacía, `ensureHeaderAndAppend`
 *   escribe el prefijo declarado — nunca ocurre con la pestaña viva creada
 *   con sus 24 columnas.
 * - Dual-write intacto a la ingesta canónica `LEADS` (ID + slug + UTMs), que
 *   es la que guarda la atribución del anuncio.
 */
async function persistDentalaraImplantesLead(
  row: LeadRow,
  env: Env,
): Promise<void | { mocked: true }> {
  // El ID se genera igual que en el resto de la clínica: es la clave de la
  // fila de `LEADS` (aquí no se escribe en la cola, que no tiene columna ID).
  row.lead_id = generateDentalaraLeadId();
  const fechaISO = new Date().toISOString();
  if (shouldUseDentalaraMock(env)) {
    const store = dentalaraMockStore.get(DENTALARA_TAB_IMPLANTES) ?? [];
    store.push(structuredClone(row));
    dentalaraMockStore.set(DENTALARA_TAB_IMPLANTES, store);
    const rawMock = dentalaraMockStore.get(DENTALARA_RAW_TAB) ?? [];
    rawMock.push(structuredClone(row));
    dentalaraMockStore.set(DENTALARA_RAW_TAB, rawMock);
    return { mocked: true };
  }
  const sheetId = DENTALARA_SHEET_ID_DEFAULT;
  const sa = serviceAccountFrom(env);
  const fetchFn = resolveSheetsFetch();
  const jwt = await createServiceAccountJwt(sa.clientEmail, sa.privateKey);
  const accessToken = await requestAccessTokenCached(fetchFn, jwt, sa.clientEmail);
  // Append acotado a A:E: con el tab entero como rango, Sheets arranca la
  // escritura fuera de la columna A cuando la hoja tiene regiones de datos
  // discontiguas (medido en vivo: fila de 5 valores cayendo en Z:AD). Con el
  // rango de columnas explícito, la tabla y el inicio de escritura quedan
  // dentro de A:E y la fila cae siempre en A-E.
  const implRow = leadRowToDentalaraImplantesValues(row, fechaISO);
  await appendValuesRow({
    fetchFn,
    accessToken,
    sheetId,
    tab: DENTALARA_TAB_IMPLANTES,
    row: implRow,
    range: `${a1Tab(DENTALARA_TAB_IMPLANTES)}!A:E`,
  });
  await appendDentalaraRaw(
    { fetchFn, accessToken, sheetId },
    leadRowToDentalaraRawValues(row, fechaISO),
  );
  return undefined;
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
    // Implantes es un flujo de UN paso: no hay `lead_id` de ida y vuelta ni
    // merge posterior, así que no pasa por la máquina de estados step 1/2.
    if (isDentalaraImplantesSlug(row.slug)) return persistDentalaraImplantesLead(row, env);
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
        // Dual-write desde el paso 1 (igual que el Sheet real): la fila
        // nace en LEADS con ID + lo disponible; el paso 2 la actualiza.
        const rawMock = dentalaraMockStore.get(DENTALARA_RAW_TAB) ?? [];
        rawMock.push(structuredClone(row));
        dentalaraMockStore.set(DENTALARA_RAW_TAB, rawMock);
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
      // LEADS bruta: update por ID (misma fila del paso 1); append solo
      // de fallback si la fila falta (lead previo al dual-write en 2 pasos).
      const rawMock = dentalaraMockStore.get(DENTALARA_RAW_TAB) ?? [];
      const rawIdx = rawMock.findIndex((r) => r.lead_id === mergedMock.lead_id);
      if (rawIdx < 0) rawMock.push(structuredClone(mergedMock));
      else rawMock[rawIdx] = structuredClone(mergedMock);
      dentalaraMockStore.set(DENTALARA_RAW_TAB, rawMock);
      return { mocked: true };
    }
    const sheetId = DENTALARA_SHEET_ID_DEFAULT;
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
      // MISMA fecha en RRHH + LEADS (el paso 2 la preserva desde la fila).
      const fechaISO = new Date().toISOString();
      const values = leadRowToDentalaraValues(row, header, fechaISO);
      const sheetGid = await resolveDentalaraSheetGid({ fetchFn, accessToken, sheetId, tab });
      await appendDentalaraRowWithFormat({ fetchFn, accessToken, sheetId, sheetGid, row: values });
      // Dual-write desde el paso 1: la fila nace en LEADS con ID + fecha
      // + lo disponible (nombre/tel/email/slug/UTMs); el paso 2 la
      // actualiza por ID. Si falla, el error se propaga igual que RRHH.
      await appendDentalaraRaw(
        { fetchFn, accessToken, sheetId },
        leadRowToDentalaraRawValues(row, fechaISO),
      );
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
    // Fila bruta en LEADS: UPDATE por ID sobre la fila creada en el paso 1
    // (misma fecha del paso 1; el override de tab no aplica: siempre
    // literal "LEADS"). Si la fila falta (lead cuyo paso 1 es previo al
    // dual-write en dos pasos, o filas legacy sin ID) → append de
    // fallback. Si falla, el error se propaga igual que la familia
    // (igual que sanchez familia+bruta).
    await updateDentalaraRawById(
      { fetchFn, accessToken, sheetId },
      merged.lead_id ?? "",
      leadRowToDentalaraRawValues(merged, fechaPaso1),
    );
    return undefined;
  },
};
