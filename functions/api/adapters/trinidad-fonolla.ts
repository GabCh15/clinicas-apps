/**
 * Trinidad Fonollá: ONE lead tab, `LEADS`, with the 34-column header the clinic
 * already uses (the same one as Bárbara Lizaur). The old campaign tab
 * (`LEADS_OR_CP`) and the tab the code used to aim at (`LEADS_IMPLANTES`, which
 * does not exist in the sheet) are frozen: nothing here reads or writes them.
 *
 * The row is aligned BY NAME against the live row 1 through
 * `TRINIDAD_FONOLLA_COLUMN_ALIASES`: the app keeps declaring its usual names
 * and the sheet decides where each value lands. A column the app uses that row
 * 1 does not declare is reported in the log and the rest is written — losing
 * the attribution is bad, losing the patient is worse.
 *
 * The new row carries the identity, the technical block (`ID`, `SLUG`, `UTM_*`)
 * and `DETALLE`; the clinic's columns (attempts, appointment, budget…) and
 * `ENLACE WHATSAPP` (a sheet formula) are never written.
 *
 * The questionnaire (step 2) completes THAT row, found by `ID`: `lead_id` is
 * the continuity, not a cookie.
 */
import { buildCreateTabRequest } from "../_lib/sheetAdmin";
import { campaignLabel } from "../_lib/campanas";
import { hojaDeClinica } from "../_lib/hojas";
import { decodeTrinidadAnswers, trinidadAnswersDetalle } from "../../../src/lib/trinidad-questionnaire";
import type { Env, LeadAdapter, LeadRow, PersistResult } from "./base";
import { formatKpCampaignDate } from "./kp-dental";
import {
  a1Tab,
  columnNameKey,
  createServiceAccountJwt,
  escribirDetalle,
  readTabGrid,
  requestAccessToken,
  resolveSheetsFetch,
  resetSheetsFetch,
  setSheetsFetch,
  TAB_GRID_LAST_COLUMN,
  toColLetters,
  updateRangeValues,
  type FetchLike,
} from "./sheets";

/** Max length for the UTM_CAMPAIGN column (utm_campaign, sanitized). */
export const TRINIDAD_FONOLLA_CAMPAIGN_MAX_LENGTH = 120;

/**
 * Resolves the UTM_CAMPAIGN cell from a lead row. Pure: never throws, never
 * blocks the lead — absent/invalid utm_campaign resolves to "".
 */
export function resolveTrinidadFonollaCampaign(row: LeadRow): string {
  const raw = row.utms?.["utm_campaign"];
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return trimmed.slice(0, TRINIDAD_FONOLLA_CAMPAIGN_MAX_LENGTH);
}

/**
 * App vocabulary: the names Trinidad Fonollá uses for its identity. They are
 * NOT the live row 1 names of `LEADS`; `TRINIDAD_FONOLLA_COLUMN_ALIASES`
 * translates them before touching the sheet.
 */
export const TRINIDAD_FONOLLA_SHEET_HEADER = [
  "FECHA ENTRADA",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
];

/**
 * Old vocabulary → live `LEADS` names. Without this bridge `FECHA ENTRADA` or
 * `MÓVIL` never find their column and the value is lost in silence.
 *
 * `CONTACTO WHATSAPP` → `ENLACE WHATSAPP` is DELIBERATELY absent: that column
 * is a sheet formula and the app must never write it.
 */
export const TRINIDAD_FONOLLA_COLUMN_ALIASES: Record<string, string> = {
  "FECHA ENTRADA": "FECHA",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA": "MOTIVO DE CONSULTA",
  "MÓVIL": "TELEFONO",
};

/**
 * Canonical key of a column: an old name and its live equivalent collapse into
 * the same key, so an alias and a live name resolve the same way.
 */
export function trinidadFonollaColumnKey(name: string): string {
  const key = columnNameKey(name);
  return TRINIDAD_FONOLLA_COLUMN_ALIASES[key] ?? key;
}

export const TRINIDAD_FONOLLA_SHEET_ID_DEFAULT = "1gT3nlqZLoDv6EAYUodox14E0g5_2K_yjNIStCtXfc5Y";

/** The ONLY lead tab this adapter writes. */
export const SHEET_TAB_TRINIDAD_FONOLLA = "LEADS";

/**
 * Destination header: the 34 columns of `LEADS`, in their order. It is only
 * used when the tab is born by code; with a live sheet its row 1 rules.
 */
export const TRINIDAD_FONOLLA_LEADS_HEADER = [
  "FECHA", "MOTIVO DE CONSULTA", "NOMBRE", "TELEFONO", "EMAIL", "ORIGEN", "CAMPAÑA",
  "DETALLE", "INTENTO DE CONTACTO #1", "INTENTO DE CONTACTO #2", "INTENTO DE CONTACTO #3",
  "INTENTO DE CONTACTO #4", "ENLACE WHATSAPP", "FECHA CITA", "¿AGENDADO?",
  "RECORDATORIO DE ASISTENCIA 24H", "RECORDATORIO DE ASISTENCIA 3H", "¿ACUDIÓ?",
  "¿COMPRÓ?", "¿COMPRÓ MÁS?", "OBSERVACIONES", "PRESUPUESTO (€)", "ACEPTADO (€)",
  "FACTURACIÓN (€)", "ESTADO", "OBSERVACIONES POST PRESUPUESTO", "ACTUALIZACIÓN SEMANAL",
  "ID", "SLUG", "UTM_SOURCE", "UTM_MEDIUM", "UTM_CAMPAIGN", "UTM_CONTENT", "UTM_TERM",
];

/**
 * Columns the new row NEEDS. When the live row 1 does not declare one of them
 * it is reported (`trinidad_fonolla_leads_columnas_faltantes`) and the rest of
 * the row is written anyway.
 */
export const TRINIDAD_FONOLLA_LEADS_REQUIRED = [
  "FECHA", "NOMBRE", "TELEFONO", "EMAIL", "DETALLE",
  "ID", "SLUG", "UTM_SOURCE", "UTM_MEDIUM", "UTM_CAMPAIGN", "UTM_CONTENT", "UTM_TERM",
];

/** Log key of the primary write: a missing column is loud, never silent. */
export const TRINIDAD_FONOLLA_LEADS_LOG_KEY = "trinidad_fonolla_leads";

/**
 * Entry date of the row: `dd/mm/aaaa hh:mm` in Madrid time, the SAME formatter
 * the campaign tabs of KP and the `LEADS` tab of Bárbara Lizaur use (one
 * reading rule for every clinic).
 *
 * Envoltorio y no alias (`= formatKpCampaignDate`): este módulo importa
 * `hojaDeClinica`, que cierra un ciclo con `hojas.ts` → `kp-dental`, y capturar
 * el VALOR de una función a través de un ciclo la deja `undefined` cuando el
 * módulo de entrada es `kp-dental`. Con el envoltorio el valor se lee al
 * llamar, cuando ya está inicializado. Lo fija
 * `tests/hojas-entrada-kp-dental.test.ts`.
 */
export const formatTrinidadFonollaDate = (instant: string | Date) => formatKpCampaignDate(instant);

/** Row values in TRINIDAD_FONOLLA_SHEET_HEADER order. */
export function leadRowToAppendValues(row: LeadRow, fechaISO = new Date().toISOString()): string[] {
  return [
    formatTrinidadFonollaDate(fechaISO),
    // The vuelta-al-cole campaign asks for the teenager's name and age instead
    // of a callback slot.
    esSlugTrinidad(row.slug) ? (row.hijo ?? "") : (row.horario ?? ""),
    row.nombre,
    row.telefono,
    row.email ?? "",
  ];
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
 * Row id of the lead: `tf-` + 16 hex of FNV-1a 64 over the NUL join of
 * (telefono, email, nombre, horario, slug), the same criterion Bárbara Lizaur
 * uses. Same content ⇒ same ID, so a retried signup never duplicates the row
 * of `LEADS`; two different contacts never share an ID.
 *
 * The ID is opaque (the hash does not expose the PII) but it IS an unsalted
 * hash of contact data: it is not a security identifier. When the row already
 * carries `lead_id` (step 2 of the questionnaire) it is respected as is: THAT
 * is the lead's id and the key that finds the row again.
 */
export function resolveTrinidadFonollaLeadId(row: LeadRow): string {
  const explicit = (row.lead_id ?? "").trim();
  if (explicit) return explicit;
  const canonical = [
    "tf-lead-v1",
    row.telefono ?? "",
    row.email ?? "",
    row.nombre ?? "",
    row.horario ?? "",
    row.slug ?? "",
  ].join("\u0000");
  return `tf-${fnv1a64Hex(canonical)}`;
}

/**
 * What the patient came for, per landing. It is NOT the slug: the slug names
 * the campaign and already lives in `SLUG`/`CAMPAÑA`. This is the service the
 * clinic needs to prepare the call; an unmapped landing leaves it empty instead
 * of inventing one.
 */
export const TRINIDAD_FONOLLA_SERVICIO_POR_LANDING: Record<string, string> = {
  // El slug es el de la URL publica. "vuelta-cole" quedo de la campana de
  // septiembre: sigue en las filas viejas de la hoja y se lee igual.
  sonrisa: "Ortodoncia",
  "vuelta-cole": "Ortodoncia",
  implantes: "Implantes",
  impl: "Implantes",
};

export const TRINIDAD_LANDING_SLUG = "sonrisa";
const TRINIDAD_SLUGS = new Set([TRINIDAD_LANDING_SLUG, "vuelta-cole"]);

/** true para las landings de Trinidad, incluido el slug historico. */
export function esSlugTrinidad(slug: string | undefined): boolean {
  return TRINIDAD_SLUGS.has(String(slug ?? "").trim());
}

export function trinidadFonollaQuePide(row: LeadRow): string {
  return TRINIDAD_FONOLLA_SERVICIO_POR_LANDING[String(row.slug ?? "").trim()] ?? "";
}

/** Technical block values, indexed by NOMBRE of the live row 1. */
export function trinidadFonollaIngestaCells(
  row: LeadRow,
  fechaISO = new Date().toISOString(),
): Record<string, string> {
  const utms = row.utms ?? {};
  const campaign = resolveTrinidadFonollaCampaign(row);
  return {
    ID: resolveTrinidadFonollaLeadId(row),
    "FECHA ENTRADA": fechaISO,
    NOMBRE: row.nombre,
    "MÓVIL": row.telefono,
    EMAIL: row.email ?? "",
    SLUG: row.slug ?? "",
    UTM_SOURCE: utms["utm_source"] ?? "",
    UTM_MEDIUM: utms["utm_medium"] ?? "",
    UTM_CAMPAIGN: campaign,
    UTM_CONTENT: utms["utm_content"] ?? "",
    UTM_TERM: utms["utm_term"] ?? "",
    CAMPAÑA: campaignLabel(campaign),
  };
}

/**
 * `DETALLE` of the new row: the data with no column of its own, one line per
 * fact and with a descriptive label (the standard's rule).
 */
export function trinidadFonollaDetalle(row: LeadRow): string {
  const motivo = leadRowToAppendValues(row)[1];
  if (!motivo) return "";
  return esSlugTrinidad(row.slug)
    ? `Nombre y edad del peque: ${motivo}`
    : `Horario de llamada: ${motivo}`;
}

/**
 * Values of the new `LEADS` row, indexed by canonical column name: identity,
 * what the patient came for, the readable campaign and the technical block.
 * The clinic's columns do not appear here — not writing them is what leaves
 * them intact.
 */
export function trinidadFonollaLeadsCells(
  row: LeadRow,
  fechaISO = new Date().toISOString(),
): Record<string, string> {
  const [fecha, , nombre, telefono, email] = leadRowToAppendValues(row, fechaISO);
  const technical = trinidadFonollaIngestaCells(row, fechaISO);
  return {
    FECHA: fecha,
    NOMBRE: nombre,
    TELEFONO: telefono,
    EMAIL: email,
    ORIGEN: trinidadFonollaQuePide(row),
    "CAMPAÑA": technical["CAMPAÑA"],
    DETALLE: trinidadFonollaDetalle(row),
    ID: technical.ID,
    SLUG: technical.SLUG,
    UTM_SOURCE: technical.UTM_SOURCE,
    UTM_MEDIUM: technical.UTM_MEDIUM,
    UTM_CAMPAIGN: technical.UTM_CAMPAIGN,
    UTM_CONTENT: technical.UTM_CONTENT,
    UTM_TERM: technical.UTM_TERM,
  };
}

// Fetch seam for tests: inject a mock so unit tests never hit real network.
export type GoFetch = FetchLike;
export function setTrinidadFonollaFetch(fn: FetchLike | undefined): void {
  setSheetsFetch(fn);
}
export function resetTrinidadFonollaFetch(): void {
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

interface TrinidadWriteCtx {
  fetchFn: FetchLike;
  accessToken: string;
  sheetId: string;
}

/** Titles of the live tabs (metadata only: no cell is read). */
async function listTabTitles(ctx: TrinidadWriteCtx): Promise<string[]> {
  const url =
    `https://sheets.googleapis.com/v4/spreadsheets/${ctx.sheetId}` +
    `?fields=${encodeURIComponent("sheets.properties.title")}`;
  const res = await ctx.fetchFn(url, { headers: { Authorization: `Bearer ${ctx.accessToken}` } });
  if (!res.ok) throw new Error(`sheets_read_failed:${res.status}`);
  const json = (await res.json()) as { sheets?: Array<{ properties?: { title?: unknown } }> };
  return (json.sheets ?? [])
    .map((sheet) => (typeof sheet?.properties?.title === "string" ? sheet.properties.title : ""))
    .filter((title) => title.length > 0);
}

/**
 * Creates `LEADS` through the `sheetAdmin` builder, so a tab born by code is
 * the same one the contract plan materializes: same ingest colour, frozen row 1.
 */
async function createIngestaTab(ctx: TrinidadWriteCtx, tab: string): Promise<void> {
  const res = await ctx.fetchFn(
    `https://sheets.googleapis.com/v4/spreadsheets/${ctx.sheetId}:batchUpdate`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${ctx.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ requests: [buildCreateTabRequest(tab, "ingesta")] }),
    },
  );
  if (!res.ok) throw new Error(`sheets_update_failed:${res.status}`);
}

/** Layout of `LEADS`: live row 1, data rows and the tab actually used. */
interface IngestaLayout {
  tab: string;
  live: string[];
  rows: string[][];
}

/**
 * Layout of `LEADS` in ONE grid read.
 *
 * A tab that does not exist yet (reading it on the real sheet returns 400) is
 * created with the canonical header; a tab typed differently (Sheets resolves
 * ranges case-insensitively) is used under its LIVE title so no second tab is
 * ever created. Any other read failure is propagated: a tab that exists but
 * cannot be read is not recreated.
 */
async function readIngestaLayout(ctx: TrinidadWriteCtx, declared: string): Promise<IngestaLayout> {
  try {
    const grid = await readTabGrid({ ...ctx, tab: declared, lastColumn: TAB_GRID_LAST_COLUMN });
    return { tab: declared, live: grid.header, rows: grid.rows };
  } catch (err) {
    const wanted = columnNameKey(declared).toLowerCase();
    const existing = (await listTabTitles(ctx)).find(
      (title) => columnNameKey(title).toLowerCase() === wanted,
    );
    if (existing && existing !== declared) {
      const grid = await readTabGrid({ ...ctx, tab: existing, lastColumn: TAB_GRID_LAST_COLUMN });
      return { tab: existing, live: grid.header, rows: grid.rows };
    }
    if (existing) throw err;
    await createIngestaTab(ctx, declared);
    return { tab: declared, live: [], rows: [] };
  }
}

/** Maps the known cells under their live column name, aliases applied both ways. */
function alignIngestaRow(live: string[], cells: Record<string, string>): string[] {
  const byName = new Map(
    Object.entries(cells).map(([name, value]) => [trinidadFonollaColumnKey(name), value]),
  );
  return live.map((column) => byName.get(trinidadFonollaColumnKey(column)) ?? "");
}

/**
 * Row where the new lead goes: right below the last one that has a NOMBRE.
 *
 * "Below the last row with anything" does not work: the WhatsApp link column is
 * a formula replicated to the end of the sheet, so the last row with content is
 * the last row of the grid and writing below it leaves the sheet (400
 * INVALID_ARGUMENT). The name does say where the real people end.
 */
function ingestaTargetRow(rows: string[][], header: string[]): number {
  const indiceNombre = header.findIndex(
    (columna) => trinidadFonollaColumnKey(columna) === trinidadFonollaColumnKey("NOMBRE"),
  );
  if (indiceNombre < 0) {
    let last = 1;
    rows.forEach((cells, index) => {
      if (cells.some((cell) => (cell ?? "").trim() !== "")) last = index + 2;
    });
    return Math.max(last + 1, 2);
  }
  let ultima = 1;
  rows.forEach((cells, index) => {
    if (String(cells[indiceNombre] ?? "").trim() !== "") ultima = index + 2;
  });
  return Math.max(ultima + 1, 2);
}

/**
 * Writes ONLY the app's own columns of the target row, grouping the contiguous
 * ones. Never the whole row: that would overwrite the WhatsApp link formula and
 * the clinic's columns with empty cells.
 *
 * `DETALLE` stays out of the segments: its cell and its note are written by
 * `escribirDetalle`, the same path the questionnaire uses. Writing it here by
 * hand was exactly what left the cell without a note.
 */
async function escribirColumnasPropias(
  ctx: TrinidadWriteCtx,
  tab: string,
  targetRow: number,
  header: string[],
  cells: Record<string, string>,
): Promise<void> {
  const clave = (name: string) => trinidadFonollaColumnKey(name);
  const detalle = header.findIndex((columna) => clave(columna) === clave("DETALLE"));
  const propias = new Set(Object.keys(cells).map(clave));
  const indices = header
    .map((columna, indice) => ({ indice, propia: propias.has(clave(columna)) }))
    .filter((entry) => entry.propia && entry.indice !== detalle)
    .map((entry) => entry.indice);
  const textoDetalle = Object.entries(cells).find(([name]) => clave(name) === clave("DETALLE"))?.[1];
  if (!indices.length && textoDetalle === undefined) return;

  const outRow = alignIngestaRow(header, cells);
  const tramos: number[][] = [];
  for (const indice of indices) {
    const ultimo = tramos.at(-1);
    if (ultimo && indice === ultimo.at(-1)! + 1) ultimo.push(indice);
    else tramos.push([indice]);
  }
  for (const tramo of tramos) {
    const desde = tramo[0];
    const hasta = tramo.at(-1)!;
    await updateRangeValues({
      ...ctx,
      range: `${a1Tab(tab)}!${toColLetters(desde + 1)}${targetRow}:${toColLetters(hasta + 1)}${targetRow}`,
      values: [outRow.slice(desde, hasta + 1)],
      valueInputOption: "RAW",
    });
  }
  if (textoDetalle !== undefined) {
    await escribirDetalle({
      ...ctx,
      tab,
      header,
      fila: targetRow,
      texto: textoDetalle,
      valueInputOption: "RAW",
    });
  }
}

/**
 * Primary write of `LEADS`, the ONLY lead tab.
 *
 * ONE read (header + rows) and ONE aligned write per contiguous segment: the
 * row is aligned by NOMBRE against the live row 1, so neither a new clinic
 * column scatters the lead nor the owner's header is rewritten.
 * `valueInputOption=RAW` stores the `+34…` phone as exact text (TELEFONO is
 * TEXT) without the sheet reinterpreting it.
 *
 * Dedup by `ID`: the ID is deterministic, so a retried lead never writes a
 * second row.
 */
async function appendTrinidadFonollaLeads(
  ctx: TrinidadWriteCtx,
  row: LeadRow,
  fechaISO: string,
): Promise<void> {
  const cells = trinidadFonollaLeadsCells(row, fechaISO);
  const { tab, live, rows } = await readIngestaLayout(ctx, SHEET_TAB_TRINIDAD_FONOLLA);
  const header = live.length > 0 ? live : [...TRINIDAD_FONOLLA_LEADS_HEADER];
  if (live.length > 0) {
    const present = new Set(header.map(trinidadFonollaColumnKey));
    const missing = TRINIDAD_FONOLLA_LEADS_REQUIRED.filter(
      (name) => !present.has(trinidadFonollaColumnKey(name)),
    );
    // A missing name can NOT cost the lead: write what the sheet declares and
    // report what it does not.
    if (missing.length > 0) {
      console.warn(`${TRINIDAD_FONOLLA_LEADS_LOG_KEY}_columnas_faltantes`, missing.join(", "));
    }
    const idIndex = header.findIndex(
      (column) => trinidadFonollaColumnKey(column) === trinidadFonollaColumnKey("ID"),
    );
    if (idIndex >= 0 && rows.some((other) => (other[idIndex] ?? "") === cells.ID)) return;
  }

  const targetRow = ingestaTargetRow(rows, header);

  // Freshly created tab (or empty row 1): header first.
  if (live.length === 0) {
    await updateRangeValues({
      ...ctx,
      range: `${a1Tab(tab)}!A1:${toColLetters(header.length)}1`,
      values: [[...header]],
      valueInputOption: "RAW",
    });
  }
  await escribirColumnasPropias(ctx, tab, targetRow, header, cells);
}

/** Label of a `DETALLE` line: the text before the first `: ` of the line. */
function detalleLabel(line: string): string {
  const separator = line.indexOf(":");
  return (separator < 0 ? line : line.slice(0, separator)).trim().toLowerCase();
}

/**
 * `DETALLE` after the questionnaire: one line per answer, `label: value`.
 *
 * Existing lines survive unless the questionnaire answers the same label again
 * (then the new value replaces it), so re-sending step 2 never duplicates a
 * line and the step-1 fact (the kid) is never lost.
 */
export function mergeDetalleLines(existing: string, lines: string[]): string {
  const fresh = new Set(lines.map(detalleLabel));
  const kept = String(existing ?? "")
    // La celda guarda los trozos con ` · ` (o con salto de línea, si la fila es
    // anterior a la normalización): las dos formas se leen igual, así que
    // reenviar el cuestionario no duplica ninguna línea.
    .split(/\n| · /)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !fresh.has(detalleLabel(line)));
  if (!lines.length) return kept.join("\n");
  return [...kept, ...lines].join("\n");
}

/**
 * Completes the row created by step 1, found by its `ID`.
 *
 * Answering the questionnaire again must not create a second row: `lead_id` is
 * the row's id and the key of the lookup. When `DETALLE` lands on the row, the
 * rest of the row (clinic columns included) is untouched.
 */
async function updateTrinidadFonollaLead(
  ctx: TrinidadWriteCtx,
  row: LeadRow,
  id: string,
): Promise<boolean> {
  const tab = SHEET_TAB_TRINIDAD_FONOLLA;
  const { header, rows } = await readTabGrid({ ...ctx, tab, lastColumn: TAB_GRID_LAST_COLUMN });
  if (!header.some((name) => name.trim())) return false;
  const buscar = (nombre: string) =>
    header.findIndex((value) => trinidadFonollaColumnKey(value) === trinidadFonollaColumnKey(nombre));
  const iId = buscar("ID");
  const iDetalle = buscar("DETALLE");
  if (iId < 0 || iDetalle < 0) {
    console.warn(`${TRINIDAD_FONOLLA_LEADS_LOG_KEY}_columnas`, "faltan ID/DETALLE para completar el paso 2");
    return false;
  }
  const index = rows.findIndex((cells) => (cells[iId] ?? "").trim() === id);
  if (index < 0) return false;
  const answers = decodeTrinidadAnswers(row.situacion);
  // Validation already rejected a non-closed body; a row without answers keeps
  // whatever `DETALLE` says instead of erasing the clinic's cell.
  if (!answers) return true;
  const lines = trinidadAnswersDetalle(answers);
  if (!lines.length) return true;
  const merged = mergeDetalleLines(rows[index]?.[iDetalle] ?? "", lines);
  if (merged === (rows[index]?.[iDetalle] ?? "")) return true;
  // La celda del `DETALLE` y su nota salen del mismo helper que el alta: un solo
  // camino, aunque el `DETALLE` se complete aquí y no al crear la fila.
  await escribirDetalle({
    ...ctx,
    tab,
    header,
    fila: index + 2,
    texto: merged,
    valueInputOption: "RAW",
  });
  return true;
}

export const trinidadFonollaAdapter: LeadAdapter = {
  async persistLead(row: LeadRow, env: Env): Promise<PersistResult> {
    const id = resolveTrinidadFonollaLeadId(row);
    // Explicit local/dev stub: SHEETS_MOCK=1 never touches Google.
    // Production Pages projects MUST NOT set this variable.
    if (env.SHEETS_MOCK === "1") return { id };
    // La hoja sale de la MISMA puerta que el resto (`hojaDeClinica`). El `??`
    // solo satisface al tipo: esta clínica está en `hojasPorDefecto`, así que
    // sin variable ya devuelve su constante (y la no-deriva la vigila
    // `tests/hojas-resolucion.test.ts`).
    const sheetId = hojaDeClinica("trinidad-fonolla", env) ?? TRINIDAD_FONOLLA_SHEET_ID_DEFAULT;
    const sa = serviceAccountFrom(env);
    const fetchFn = resolveSheetsFetch();
    const jwt = await createServiceAccountJwt(sa.clientEmail, sa.privateKey);
    const accessToken = await requestAccessToken(fetchFn, jwt);
    const ctx = { fetchFn, accessToken, sheetId };
    // Step 2 (the questionnaire) completes the row step 1 created: it never
    // appends a second one, and an id nobody knows is an error the page shows.
    if (row.step === 2) {
      const updated = await updateTrinidadFonollaLead(ctx, row, id);
      if (!updated) throw new Error("lead_not_found");
      return { id };
    }
    // SAME date for every cell of the lead (one lead = one instant).
    const fechaISO = new Date().toISOString();
    await appendTrinidadFonollaLeads(ctx, row, fechaISO);
    return { id };
  },
};
