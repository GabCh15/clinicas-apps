import type { Env, LeadAdapter, LeadRow } from "./base";
import { newIngestaHeader } from "../_lib/sheetAdmin";
import { clinicSheet } from "../_lib/sheetContract";
import {
  a1Tab,
  appendValuesRow,
  columnNameKey,
  createServiceAccountJwt,
  findLastContentRow,
  findRowIndexById,
  getTabHeaderRow,
  requestAccessToken,
  resolveSheetsFetch,
  resetSheetsFetch,
  setSheetsFetch,
  toColLetters,
  updateRangeValues,
  type FetchLike,
} from "./sheets";

/**
 * Ingesta de KP Dental: una sola cola, la campaña de implantes.
 *
 * La hoja es la de la clínica (S4) y su pestaña `LEADS_IMPLANTES` (gid
 * 815263753) también: el dueño la formateó ENTERA a mano (colores,
 * validaciones, 1048 filas) y le puso SU cabecera. De ahí las tres reglas de la
 * cola de campaña:
 *
 * - Nada de `values.append`: con el tab formateado de punta a punta, Google
 *   appendea después de la última fila CON FORMATO (la 1048, medido en vivo) y
 *   no debajo del último lead. La primera fila libre se calcula con un ancla y
 *   se escribe con `values.update` sobre el rango exacto de esa fila.
 * - Columnas por NOMBRE contra la fila 1 viva (nunca por posición): lo que la
 *   cabecera no declara no se escribe, y una celda que ya tiene algo (dato o
 *   fórmula del dueño) no se toca. `CONTACTO WHATSAPP` ya trae la fórmula del
 *   enlace en todas las filas — escribirla la borraría — y el enlace se
 *   rellena solo desde MÓVIL (`INDIRECT("D" & ROW())`).
 * - Cero escrituras de formato y cero reescrituras de la fila 1: el formato es
 *   del dueño.
 */

/** Variable de entorno con la planilla de la clínica (S8). Sin default: se inyecta en Pages. */
export const KP_DENTAL_SHEET_ID_ENV = "SHEET_ID_KP_DENTAL";

/** Única pestaña que escribe la landing (`/impl`). */
export const KP_DENTAL_TAB = "LEADS_IMPLANTES";

/** Max length for the UTM_CAMPAIGN column (utm_campaign, sanitized). */
export const KP_CAMPAIGN_MAX_LENGTH = 120;

/**
 * Resuelve la celda UTM_CAMPAIGN desde el lead. Puro: nunca lanza ni bloquea el
 * lead — una campaña ausente o inválida resuelve a "".
 */
export function resolveKpCampaign(row: LeadRow): string {
  const raw = row.utms?.["utm_campaign"];
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return trimmed.slice(0, KP_CAMPAIGN_MAX_LENGTH);
}

const FNV_OFFSET_64 = 0xcbf29ce484222325n;
const FNV_PRIME_64 = 0x100000001b3n;
const UINT64_MASK = 0xffffffffffffffffn;

/** FNV-1a 64-bit → 16 lowercase hex chars. Sync, dependency-free, determinista. */
function fnv1a64Hex(input: string): string {
  let hash = FNV_OFFSET_64;
  for (const ch of input) {
    hash ^= BigInt(ch.codePointAt(0) ?? 0);
    hash = (hash * FNV_PRIME_64) & UINT64_MASK;
  }
  return hash.toString(16).padStart(16, "0");
}

/**
 * ID de la fila KP (columna ID = AA), mismo criterio que el de GOI: el repo no
 * tiene un generador genérico de lead-id, así que en vez de dejar la columna
 * vacía se deriva una huella **estable y determinista** de la fila:
 * `kp-` + 16 hex de FNV-1a 64 sobre el NUL-join de (telefono, email, nombre,
 * horario, slug) con la etiqueta de versión `kp-lead-v1`. Mismo contenido ⇒
 * mismo ID (dedup de reintentos); contactos distintos ⇒ IDs distintos. No
 * depende de la fecha ni del aleatorio. El ID es opaco: el hash no expone la
 * PII en claro, pero SÍ es un hash sin sal de datos de contacto (no usar como
 * identificador de seguridad).
 *
 * Si la fila ya trae un `lead_id` explícito (mecanismo existente del repo) se
 * respeta tal cual (trim).
 */
export function resolveKpLeadId(row: LeadRow): string {
  const explicit = (row.lead_id ?? "").trim();
  if (explicit) return explicit;
  const canonical = [
    "kp-lead-v1",
    row.telefono ?? "",
    row.email ?? "",
    row.nombre ?? "",
    row.horario ?? "",
    row.slug ?? "",
  ].join("\u0000");
  return `kp-${fnv1a64Hex(canonical)}`;
}

/**
 * Vocabulario canónico de la cola de campaña: los 30 nombres del contrato
 * histórico de GOI (A..AD).
 *
 * YA NO es el layout de la pestaña. El dueño re-formateó `LEADS_IMPLANTES` con
 * SU cabecera (hoy 24 columnas A..X), así que lo que se escribe lo decide la
 * fila 1 viva, por NOMBRE (ver `kpCampaignCells` y `placeKpCampaignRow`). Este
 * arreglo se conserva como vocabulario declarado y para comparar con el
 * contrato de GOI.
 */
export const KP_DENTAL_SHEET_HEADER = [
  "FECHA",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  "NOMBRE",
  "TELEFONO",
  "EMAIL",
  "INTENTO DE CONTACTO #1",
  "INTENTO DE CONTACTO #2",
  "INTENTO DE CONTACTO #3",
  "INTENTO DE CONTACTO #4",
  "ENLACE WHATSAPP",
  "ENVIO WHATSAPP",
  "FECHA CITA",
  "¿AGENDADO?",
  "RECORDATORIO DE ASISTENCIA 24H",
  "RECORDATORIO DE ASISTENCIA 3H",
  "¿ACUDIÓ?",
  "¿COMPRÓ?",
  "¿COMPRÓ MÁS?",
  "OBSERVACIONES",
  "PRESUPUESTO (€)",
  "ACEPTADO (€)",
  "FACTURACIÓN (€)",
  "ESTADO",
  "OBSERVACIONES POST PRESUPUESTO",
  "ACTUALIZACIÓN SEMANAL",
  "MOTIVO DE ACTUALIZACIÓN - ESTADO DEL CLIENTE",
  "ID",
  "UTM_SOURCE",
  "UTM_MEDIUM",
  "UTM_CAMPAIGN",
];

/** Columna que identifica al lead: dato obligatorio y ancla del barrido de filas. */
export const KP_NAME_COLUMN_NAME = "NOMBRE";

/**
 * Alias del teléfono de contacto. Es el único dato que permite devolver la
 * llamada al lead, así que una cabecera sin ninguno de los dos se rechaza (ver
 * `ensureKpCampaignLayout`).
 */
export const KP_PHONE_COLUMN_NAMES = ["MÓVIL", "TELEFONO"] as const;

/**
 * Valores que la app sabe aportar, indexados por NOMBRE de columna.
 *
 * NO incluye la columna del enlace de WhatsApp: la pestaña viva ya la trae como
 * fórmula en TODAS las filas (`=HYPERLINK(... INDIRECT("D" & ROW()) ...)`, que
 * se rellena sola desde el móvil), y escribir encima la borraría. Por eso la
 * cola se rellena escribiendo MÓVIL y nada más en esa zona.
 *
 * Tampoco se inventa nada: `ID` y los `UTM_*` solo se escriben si la cabecera
 * viva declara esas columnas (su casa es la ingesta consolidada `LEADS`). La
 * campaña nunca bloquea: "" si falta. El ID nunca queda vacío: ver
 * `resolveKpLeadId`.
 */
export function kpCampaignCells(
  row: LeadRow,
  fechaISO = new Date().toISOString(),
): Record<string, string> {
  const utms = row.utms ?? {};
  const cells: Record<string, string> = {
    FECHA: fechaISO,
    "FECHA ENTRADA": fechaISO,
    "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA": row.horario ?? "",
    [KP_NAME_COLUMN_NAME]: row.nombre,
    EMAIL: row.email ?? "",
    ID: resolveKpLeadId(row),
    UTM_SOURCE: utms["utm_source"] ?? "",
    UTM_MEDIUM: utms["utm_medium"] ?? "",
    UTM_CAMPAIGN: resolveKpCampaign(row),
  };
  for (const name of KP_PHONE_COLUMN_NAMES) cells[name] = row.telefono;
  return cells;
}

/** Mapa nombre-de-columna normalizado → valor, para alinear contra la fila 1 viva. */
function kpCampaignCellMap(cells: Record<string, string>): Map<string, string> {
  return new Map(Object.entries(cells).map(([name, value]) => [columnNameKey(name), value]));
}

/* --------------------------------------------------------------------------
 * Ingesta consolidada `LEADS` (dual-write).
 *
 * Decisión del usuario (L3): `LEADS` es donde caen TODOS los leads sin
 * importar la campaña y guarda los datos técnicos (ID, SLUG, los seis UTMs,
 * horario); las pestañas de campaña son la cola de trabajo de la clínica. La
 * pestaña la declara el contrato (`CLINIC_SHEETS` → `ingestaTab`) y aquí solo
 * se escribe, con el mismo patrón que la ingesta de GOI: misma fecha que la
 * cola, dedup por ID (reintentos) y append acotado por rango explícito. La
 * fila se alinea por NOMBRE contra la fila 1 viva, así que añadir columnas a
 * la pestaña (p. ej. la del niño) no desparrama la escritura.
 * ------------------------------------------------------------------------ */

/** Clave de log cuando la escritura best-effort de la ingesta falla. */
export const KP_INGESTA_LOG_KEY = "kp_dental_leads_ingesta_error";

/** Nombre de la ingesta: SIEMPRE el declarado en el contrato, nunca un literal local. */
export function kpIngestaTab(): string {
  const declared = clinicSheet("kp-dental")?.ingestaTab;
  if (!declared) throw new Error("kp_dental_ingesta_tab_not_declared");
  return declared;
}

/** Cabecera completa de la ingesta (base universal + campos de landing de KP). */
export function kpIngestaHeader(): string[] {
  const clinic = clinicSheet("kp-dental");
  if (!clinic) throw new Error("kp_dental_contract_missing");
  return newIngestaHeader(clinic.queues);
}

/**
 * Forma CRUDA de la fila de ingesta: las columnas conocidas de KP, por NOMBRE.
 *
 * `kpIngestaHeader()` es el vocabulario DECLARADO (base universal + los campos
 * de landing que las colas de KP capturan: hoy, motivo). La cabecera viva de la
 * pestaña puede traer columnas extra (la hoja medida añade
 * `NOMBRE Y EDAD DEL NIÑO`); por eso la fila se alinea por NOMBRE contra la
 * fila 1 viva y ninguna columna se resuelve por posición.
 */
export function kpIngestaCells(
  row: LeadRow,
  fechaISO = new Date().toISOString(),
): Record<string, string> {
  const utms = row.utms ?? {};
  return {
    ID: resolveKpLeadId(row),
    "FECHA ENTRADA": fechaISO,
    NOMBRE: row.nombre,
    "MÓVIL": row.telefono,
    EMAIL: row.email ?? "",
    // Ninguna landing de KP declara categoría: la app no se inventa taxonomía.
    CATEGORIA: "",
    SLUG: row.slug ?? "",
    UTM_SOURCE: utms["utm_source"] ?? "",
    UTM_MEDIUM: utms["utm_medium"] ?? "",
    UTM_CAMPAIGN: resolveKpCampaign(row),
    UTM_CONTENT: utms["utm_content"] ?? "",
    UTM_TERM: utms["utm_term"] ?? "",
    "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA": row.horario ?? "",
    "NOMBRE Y EDAD DEL NIÑO": row.hijo ?? "",
  };
}

interface KpWriteCtx {
  fetchFn: FetchLike;
  accessToken: string;
  sheetId: string;
}

/**
 * Deja la ingesta lista para escribir y devuelve la fila 1 viva con la que
 * alinear la fila nueva:
 * - Pestaña vacía → PUT de la cabecera del contrato (nunca se fuerza encima
 *   de datos existentes).
 * - Pestaña viva → debe llevar todo el vocabulario del contrato; si no,
 *   `sheets_header_mismatch:<TAB>` (la ingesta es de la app: una cabecera
 *   ajena desparramaría la fila, misma guarda que la ingesta de GOI).
 */
async function ensureKpIngestaReady(ctx: KpWriteCtx): Promise<string[]> {
  const tab = kpIngestaTab();
  const contract = kpIngestaHeader();
  const live = await getTabHeaderRow({ ...ctx, tab });
  if (live.length === 0) {
    await updateRangeValues({
      ...ctx,
      range: `${a1Tab(tab)}!A1:${toColLetters(contract.length)}1`,
      values: [[...contract]],
    });
    return [...contract];
  }
  const present = new Set(live.map(columnNameKey));
  const missing = contract.filter((name) => !present.has(columnNameKey(name)));
  if (missing.length > 0) {
    throw new Error(`sheets_header_mismatch:${tab} missing (${missing.join(", ")})`);
  }
  return live;
}

/** Mapea las celdas conocidas bajo el nombre de su columna en la fila 1 viva. */
function alignKpIngestaRow(live: string[], cells: Record<string, string>): string[] {
  const byName = new Map(
    Object.entries(cells).map(([name, value]) => [columnNameKey(name), value]),
  );
  return live.map((col) => byName.get(columnNameKey(col)) ?? "");
}

/**
 * Dual-write a la ingesta `LEADS`.
 *
 * Sin duplicados en reintentos: el ID es determinista (`resolveKpLeadId`), así
 * que si la fila ya está en la columna ID no se vuelve a escribir (misma regla
 * de upsert por ID que el raw de dentalara). El append va acotado a
 * `'TAB'!A:<ancho vivo>` para que Sheets no arranque la escritura fuera de A.
 */
async function appendKpIngesta(ctx: KpWriteCtx, row: LeadRow, fechaISO: string): Promise<void> {
  const tab = kpIngestaTab();
  const live = await ensureKpIngestaReady(ctx);
  const leadId = resolveKpLeadId(row);
  const idIndex = live.findIndex((col) => columnNameKey(col) === "ID");
  if (idIndex >= 0) {
    const existing = await findRowIndexById({
      ...ctx,
      tab,
      leadId,
      idColumn: toColLetters(idIndex + 1),
    });
    if (existing !== null) return;
  }
  const outRow = alignKpIngestaRow(live, kpIngestaCells(row, fechaISO));
  await appendValuesRow({
    ...ctx,
    tab,
    row: outRow,
    range: `${a1Tab(tab)}!A:${toColLetters(live.length)}`,
  });
}

/* --------------------------------------------------------------------------
 * Cola de campaña `LEADS_IMPLANTES`: primera fila libre, por NOMBRE, sin tocar
 * el formato ni la fila 1.
 *
 * El dueño formateó el tab entero (colores, validaciones, 1048 filas) y le puso
 * su cabecera. Dos consecuencias medidas en vivo:
 * 1. `values.append` ya no sirve: con la hoja formateada de punta a punta,
 *    Google appendea después de la última fila CON FORMATO (la 1048), no debajo
 *    del último lead. La fila se calcula con un ancla y se escribe con
 *    `values.update` sobre el rango exacto.
 * 2. La columna `CONTACTO WHATSAPP` trae la fórmula del enlace en TODAS las
 *    filas: ahí no se escribe nunca, y en general no se pisa ninguna celda que
 *    ya tenga contenido (fórmula o dato del dueño).
 * ------------------------------------------------------------------------ */

interface KpCampaignLayout {
  /** Fila 1 viva: ancho, orden y qué columnas existen. */
  header: string[];
  /** Columna ancla (1-based) del barrido de filas: `NOMBRE`, o el teléfono. */
  anchorColumn: number;
}

/**
 * Fila 1 viva de la cola, validada. Falla en voz alta (código `sheets_*` → 502
 * en la ruta) cuando la cabecera no sirve para colocar un lead:
 * - fila 1 vacía o sin ningún nombre conocido → no se adivina un layout;
 * - sin columna de teléfono → el lead no se podría llamar de vuelta.
 *
 * El ancla del barrido es `NOMBRE` y, si la cabecera no lo declara, el teléfono.
 * NUNCA la columna del enlace: está llena de fórmulas hasta el fondo.
 */
async function ensureKpCampaignLayout(ctx: KpWriteCtx): Promise<KpCampaignLayout> {
  const header = await getTabHeaderRow({ ...ctx, tab: KP_DENTAL_TAB });
  const present = new Map<string, number>();
  header.forEach((name, index) => {
    const key = columnNameKey(name);
    if (key.length > 0 && !present.has(key)) present.set(key, index);
  });
  if (present.size === 0) {
    throw new Error(`sheets_header_mismatch:${KP_DENTAL_TAB} missing (header)`);
  }
  const phones = KP_PHONE_COLUMN_NAMES.filter((name) => present.has(columnNameKey(name)));
  if (phones.length === 0) {
    throw new Error(
      `sheets_header_mismatch:${KP_DENTAL_TAB} missing (${KP_PHONE_COLUMN_NAMES.join(" | ")})`,
    );
  }
  const anchorName = [KP_NAME_COLUMN_NAME, ...phones].find((name) =>
    present.has(columnNameKey(name)),
  )!;
  return { header, anchorColumn: present.get(columnNameKey(anchorName))! + 1 };
}

/**
 * Lee la fila destino con `valueRenderOption=FORMULA`: una celda con fórmula
 * debe verse como fórmula (no como su resultado, que puede renderizar ""),
 * porque escribirle "" encima la borraría.
 */
async function readKpCampaignRow(args: {
  fetchFn: FetchLike;
  accessToken: string;
  sheetId: string;
  sheetRow: number;
  lastCol: string;
}): Promise<string[]> {
  const { fetchFn, accessToken, sheetId, sheetRow, lastCol } = args;
  const range = encodeURIComponent(`${a1Tab(KP_DENTAL_TAB)}!A${sheetRow}:${lastCol}${sheetRow}`);
  const url =
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${range}` +
    `?valueRenderOption=FORMULA`;
  const res = await fetchFn(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) throw new Error(`sheets_read_failed:${res.status}`);
  const json = (await res.json()) as { values?: unknown[][] };
  const raw = Array.isArray(json.values?.[0]) ? json.values[0] : [];
  return raw.map((value) => String(value ?? ""));
}

/** Agrupa índices de columna en runs contiguos: cada run es un único update. */
function contiguousRuns(indices: number[]): Array<{ start: number; end: number }> {
  const runs: Array<{ start: number; end: number }> = [];
  for (const index of [...indices].sort((a, b) => a - b)) {
    const last = runs[runs.length - 1];
    if (last && index === last.end + 1) last.end = index;
    else runs.push({ start: index, end: index });
  }
  return runs;
}

/**
 * Coloca el lead en la primera fila libre de la cola.
 *
 * 1. Lee la fila 1 viva y valida que sirva (ver `ensureKpCampaignLayout`).
 * 2. Barre la columna ancla hasta la última fila con contenido y suma uno: la
 *    primera fila libre. Nunca la 1 (cabecera) y nunca "la 2 por decreto": el
 *    dueño borra filas, así que la libre sube.
 * 3. Lee esa fila y rellena SOLO las celdas vacías de las columnas que la
 *    cabecera declara; lo que ya tenga dato o fórmula se queda como está.
 * 4. Escribe con `values.update` por runs contiguos: cero `append`, cero
 *    formato, cero filas ajenas tocadas.
 */
async function placeKpCampaignRow(ctx: KpWriteCtx, row: LeadRow, fechaISO: string): Promise<void> {
  const layout = await ensureKpCampaignLayout(ctx);
  const width = layout.header.length;
  const last = await findLastContentRow({
    ...ctx,
    tab: KP_DENTAL_TAB,
    width,
    anchorColumn: layout.anchorColumn,
  });
  const sheetRow = Math.max(last + 1, 2);
  const existing = await readKpCampaignRow({
    ...ctx,
    sheetRow,
    lastCol: toColLetters(width),
  });
  const cells = kpCampaignCellMap(kpCampaignCells(row, fechaISO));
  const fills: Array<{ index: number; value: string }> = [];
  layout.header.forEach((name, index) => {
    const key = columnNameKey(name);
    if (key.length === 0) return; // columna sin nombre: es del dueño
    const value = cells.get(key);
    if (value === undefined || value === "") return; // no la conocemos o no hay dato
    // Fórmula o dato del dueño: no se toca (escribirle "" la borraría).
    if (String(existing[index] ?? "").trim() !== "") return;
    fills.push({ index, value });
  });
  if (fills.length === 0) {
    // Defensivo: el ancla ES una columna de entrada, así que su celda está
    // vacía por construcción. Si algún día deja de serlo, mejor fallar en voz
    // alta que escribir una fila vacía.
    throw new Error("sheets_append_failed:nothing_to_write");
  }
  for (const run of contiguousRuns(fills.map((fill) => fill.index))) {
    const values = fills
      .filter((fill) => fill.index >= run.start && fill.index <= run.end)
      .map((fill) => fill.value);
    await updateRangeValues({
      ...ctx,
      range:
        `${a1Tab(KP_DENTAL_TAB)}!${toColLetters(run.start + 1)}${sheetRow}:` +
        `${toColLetters(run.end + 1)}${sheetRow}`,
      values: [values],
    });
  }
}

// Fetch seam for tests: inject a mock so unit tests never hit real network.
export type KpFetch = FetchLike;
export function setKpDentalFetch(fn: FetchLike | undefined): void {
  setSheetsFetch(fn);
}
export function resetKpDentalFetch(): void {
  resetSheetsFetch();
}

interface ServiceAccount {
  client_email?: unknown;
  private_key?: unknown;
}

function serviceAccountFrom(env: Env): { clientEmail: string; privateKey: string } {
  const raw = env.GOOGLE_SA_JSON;
  if (!raw) throw new Error("missing GOOGLE_SA_JSON");
  let parsed: ServiceAccount;
  try {
    parsed = JSON.parse(raw) as ServiceAccount;
  } catch {
    throw new Error("invalid GOOGLE_SA_JSON");
  }
  if (typeof parsed.client_email !== "string" || typeof parsed.private_key !== "string") {
    throw new Error("invalid GOOGLE_SA_JSON");
  }
  // SA keys stored in env often carry literal "\n" sequences — normalize to PEM newlines.
  return { clientEmail: parsed.client_email, privateKey: parsed.private_key.replace(/\\n/g, "\n") };
}

export const kpDentalAdapter: LeadAdapter = {
  async persistLead(row: LeadRow, env: Env): Promise<void> {
    // Explicit local/dev stub: SHEETS_MOCK=1 never touches Google.
    // Production Pages projects MUST NOT set this variable.
    if (env.SHEETS_MOCK === "1") return undefined;
    const sheetId = env[KP_DENTAL_SHEET_ID_ENV];
    if (!sheetId) throw new Error(`missing ${KP_DENTAL_SHEET_ID_ENV}`);
    const sa = serviceAccountFrom(env);
    const fetchFn = resolveSheetsFetch();
    const jwt = await createServiceAccountJwt(sa.clientEmail, sa.privateKey);
    const accessToken = await requestAccessToken(fetchFn, jwt);
    // MISMA fecha en la cola y en la ingesta (un lead = un instante).
    const fechaISO = new Date().toISOString();
    // Cola de campaña: primera fila libre, columnas por NOMBRE y solo celdas
    // vacías. Nada de `append` (el tab está formateado entero) y nada de
    // formato/cabecera: eso es del dueño (ver `placeKpCampaignRow`).
    await placeKpCampaignRow({ fetchFn, accessToken, sheetId }, row, fechaISO);
    // Dual-write best-effort a la ingesta `LEADS`: la cola de campaña es la
    // fuente de verdad y YA está escrita, así que un fallo de la ingesta se
    // registra y NUNCA pierde el lead ni hace fallar la petición.
    try {
      await appendKpIngesta({ fetchFn, accessToken, sheetId }, row, fechaISO);
    } catch (err) {
      console.warn(KP_INGESTA_LOG_KEY, err);
    }
    return undefined;
  },
};
