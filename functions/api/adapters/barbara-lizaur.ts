import type { Env, LeadAdapter, LeadRow } from "./base";
import { buildCreateTabRequest } from "../_lib/sheetAdmin";
import { campaignLabel } from "../_lib/campanas";
import { clinicSheet, requiredIngestaHeader } from "../_lib/sheetContract";
import { isBarbaraNavidad } from "../_lib/validate";
import { formatKpCampaignDate } from "./kp-dental";
import {
  a1Tab,
  columnNameKey,
  createServiceAccountJwt,
  ensureHeaderAndAppend,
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

/**
 * Bárbara Lizaur: una pestaña de campaña del dueño (`LEADS_IMPLANTES`) y la
 * consolidada `LEADS`, que la app crea y mantiene.
 *
 * Medido en vivo (hoja `1tRX9rQcv_PAuEDti8ulGhbRnqq0JSPW1qVld-7KXqF0`): la
 * fila 1 de `LEADS_IMPLANTES` dice `FECHA ENTRADA | HORARIO PARA LLAMAR / MOTIVO
 * DE CONSULTA | NOMBRE | MÓVIL | EMAIL | CONTACTO WHATSAPP | INTENTO CONTACTO
 * #1 | INTENTO CONTACTO #2`. La app declara SÓLO ese prefijo de cinco columnas y
 * nunca lo amplía: declarar `FECHA` o `CAMPAÑA`, que no existen, hacía que
 * `ensureHeaderAndAppend` reescribiera la fila 1 del dueño con dos columnas
 * inventadas y dejara `FECHA ENTRADA` vacía en cada lead nuevo.
 *
 * La atribución (los cinco `UTM_*`, el `ID`, `CATEGORIA`, `SLUG`) no vive en la
 * pestaña del dueño: va a la consolidada `LEADS`, junto con el ISO crudo. Las
 * dos pestañas se cruzan por el ID del lead (`resolveBarbaraLizaurLeadId`).
 */

function sheetIdFor(clinic: string, env: Env): string | undefined {
  return env[`SHEET_ID_${clinic.toUpperCase().replace(/-/g, "_")}`];
}

/** Max length for the UTM_CAMPAIGN column (utm_campaign, sanitized). */
export const BARBARA_LIZAUR_CAMPAIGN_MAX_LENGTH = 120;

/**
 * Resolves the UTM_CAMPAIGN cell from a lead row. Pure: never throws, never
 * blocks the lead — absent/invalid utm_campaign resolves to "".
 */
export function resolveBarbaraLizaurCampaign(row: LeadRow): string {
  const raw = row.utms?.["utm_campaign"];
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return trimmed.slice(0, BARBARA_LIZAUR_CAMPAIGN_MAX_LENGTH);
}

/**
 * Prefijo de identidad que la app escribe en la pestaña de campaña
 * `LEADS_IMPLANTES`: EXACTAMENTE las columnas que existen en la fila 1 viva.
 *
 * Desde `CONTACTO WHATSAPP` la pestaña es del dueño (intentos, enlace de
 * WhatsApp): la app no escribe, no lee y no añade nada ahí. Tampoco hay columna
 * de campaña: `CAMPAÑA` vive como `UTM_CAMPAIGN` en la consolidada `LEADS`.
 */
export const BARBARA_LIZAUR_SHEET_HEADER = [
  "FECHA ENTRADA",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
];

export const BARBARA_LIZAUR_SHEET_ID_DEFAULT = "1tRX9rQcv_PAuEDti8ulGhbRnqq0JSPW1qVld-7KXqF0";

/** Nombre LITERAL de la pestaña de campaña medida en vivo. */
export const SHEET_TAB_BARBARA_LIZAUR = "LEADS_IMPLANTES";

/**
 * Fecha de entrada de la pestaña de campaña: `dd/mm/aaaa hh:mm` en hora de
 * Madrid, el MISMO formateador que usan las pestañas de campaña de KP (una sola
 * regla de lectura para todas las clínicas).
 */
export const formatBarbaraLizaurDate = formatKpCampaignDate;

/** Row values in BARBARA_LIZAUR_SHEET_HEADER order. */
export function leadRowToAppendValues(row: LeadRow, fechaISO = new Date().toISOString()): string[] {
  return [
    formatBarbaraLizaurDate(fechaISO),
    isBarbaraNavidad(row.clinic, row.slug)
      ? `Navidad · Pendiente de responder [${resolveBarbaraLizaurLeadId(row)}]`
      : row.horario ?? "",
    row.nombre,
    row.telefono,
    row.email ?? "",
  ];
}

/* --------------------------------------------------------------------------
 * Ingesta consolidada `LEADS`.
 *
 * La pestaña la declara el contrato (`CLINIC_SHEETS` → `ingestaTab`) y NO
 * existía en la hoja de Bárbara: leerla devolvía 400. Se crea aquí, la primera
 * vez, con la cabecera canónica de 12 columnas (la misma de KP), y desde
 * entonces cada lead deja UNA fila con los datos técnicos: ISO, `ID`,
 * `CATEGORIA`, `SLUG` y los cinco UTMs.
 *
 * La cabecera de la consolidada es la base universal, sin los campos de landing
 * de las colas (`motivo`, `niño`): esos son la vista de trabajo de la clínica y
 * la consolidada es la cola técnica donde manda el dato crudo.
 *
 * La escritura es best-effort: la pestaña de campaña YA está escrita, así que un
 * fallo aquí se registra (`BARBARA_LIZAUR_INGESTA_LOG_KEY`) y nunca pierde el
 * lead ni devuelve error al paciente.
 * ------------------------------------------------------------------------ */

/** Clave de log cuando la escritura best-effort de la ingesta falla. */
export const BARBARA_LIZAUR_INGESTA_LOG_KEY = "barbara_lizaur_leads_ingesta_error";

/** Nombre de la ingesta: SIEMPRE el declarado en el contrato, nunca un literal local. */
export function barbaraLizaurIngestaTab(): string {
  const declared = clinicSheet("barbara-lizaur")?.ingestaTab;
  if (!declared) throw new Error("barbara_lizaur_ingesta_tab_not_declared");
  return declared;
}

/** Cabecera canónica de la consolidada: la base universal (12 columnas). */
export function barbaraLizaurIngestaHeader(): string[] {
  return requiredIngestaHeader();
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
 * ID del lead, con el mismo criterio que KP y GOI (el repo no tiene un
 * generador genérico de lead-id): `bl-` + 16 hex de FNV-1a 64 sobre el
 * NUL-join de (telefono, email, nombre, horario, slug). Mismo contenido ⇒ mismo
 * ID, así que un reintento del mismo lead no duplica la fila de `LEADS`; dos
 * contactos distintos nunca comparten ID. No depende de la fecha ni del azar.
 *
 * El ID es opaco (el hash no expone la PII en claro) pero SÍ es un hash sin sal
 * de datos de contacto: no se usa como identificador de seguridad. Si el lead ya
 * trae `lead_id` (mecanismo existente del repo) se respeta tal cual: ESE es el ID
 * del lead y es la clave que cruza las dos pestañas.
 */
export function resolveBarbaraLizaurLeadId(row: LeadRow): string {
  const explicit = (row.lead_id ?? "").trim();
  if (explicit) return explicit;
  const canonical = [
    "bl-lead-v1",
    row.telefono ?? "",
    row.email ?? "",
    row.nombre ?? "",
    row.horario ?? "",
    row.slug ?? "",
  ].join("\u0000");
  return `bl-${fnv1a64Hex(canonical)}`;
}

/**
 * Valores de la fila consolidada, indexados por NOMBRE de columna. La fila se
 * alinea después contra la fila 1 viva, así que una columna que el dueño añada
 * a la consolidada no desparrama la escritura.
 *
 * `CATEGORIA` queda vacía: ninguna landing de Bárbara declara categoría y la app
 * no se inventa una taxonomía. La fecha es el ISO crudo (la consolidada es la
 * cola técnica); la legible es la de la pestaña de campaña.
 *
 * `CAMPAÑA` (12.ª columna del contrato) lleva el nombre legible del id que va en
 * `UTM_CAMPAIGN`, resuelto por el mapa compartido `_lib/campanas.ts`.
 */
export function barbaraLizaurIngestaCells(
  row: LeadRow,
  fechaISO = new Date().toISOString(),
): Record<string, string> {
  const utms = row.utms ?? {};
  const campaign = resolveBarbaraLizaurCampaign(row);
  return {
    ID: resolveBarbaraLizaurLeadId(row),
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
    "CAMPAÑA": campaignLabel(campaign),
  };
}

interface BarbaraWriteCtx {
  fetchFn: FetchLike;
  accessToken: string;
  sheetId: string;
}

/** Títulos de las pestañas vivas (sólo metadatos: no lee ninguna celda). */
async function listTabTitles(ctx: BarbaraWriteCtx): Promise<string[]> {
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
 * Crea la consolidada. Reutiliza el constructor de `sheetAdmin`
 * (`buildCreateTabRequest`) para que una pestaña nacida por código sea igual a
 * la que materializa el plan del contrato: mismo color de ingesta y fila 1
 * congelada. La cabecera la escribe la llamada siguiente.
 */
async function createIngestaTab(ctx: BarbaraWriteCtx, tab: string): Promise<void> {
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

/** Layout de la ingesta: fila 1 viva, filas de datos y la pestaña realmente usada. */
interface IngestaLayout {
  tab: string;
  live: string[];
  rows: string[][];
}

/**
 * Layout de la consolidada en UNA lectura del grid.
 *
 * Si la pestaña no existe todavía (en la hoja real leerla devuelve 400) se crea
 * con la cabecera canónica; si existe con otro tecleo (Sheets resuelve los
 * rangos sin distinguir mayúsculas) se usa el título VIVO para no crear una
 * segunda pestaña con el mismo nombre. Cualquier otro fallo de lectura se
 * propaga: una pestaña que existe pero no se puede leer no se recrea.
 */
async function readIngestaLayout(ctx: BarbaraWriteCtx, declared: string): Promise<IngestaLayout> {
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

/** Mapea las celdas conocidas bajo el nombre de su columna en la fila 1 viva. */
function alignIngestaRow(live: string[], cells: Record<string, string>): string[] {
  const byName = new Map(Object.entries(cells).map(([name, value]) => [columnNameKey(name), value]));
  return live.map((column) => byName.get(columnNameKey(column)) ?? "");
}

/** Primera fila libre: la última OCUPADA (fila 2 en adelante) más uno. */
function ingestaTargetRow(rows: string[][]): number {
  let last = 1;
  rows.forEach((cells, index) => {
    if (cells.some((cell) => (cell ?? "").trim() !== "")) last = index + 2;
  });
  return Math.max(last + 1, 2);
}

/**
 * Dual-write a la consolidada `LEADS`: UNA lectura (cabecera + filas) y UNA
 * escritura con `values` en un rango explícito que empieza en A.
 *
 * Sin `values.append`: con la pestaña ocupada Google detecta "su" tabla y puede
 * arrancar la escritura fuera de la columna A. `valueInputOption=RAW` guarda el
 * ISO y el móvil (`+34…`) como texto exacto, sin que la hoja los reinterprete.
 *
 * Dedup por ID: el ID es determinista, así que un reintento del mismo lead no
 * escribe una segunda fila.
 */
async function appendBarbaraLizaurIngesta(
  ctx: BarbaraWriteCtx,
  row: LeadRow,
  fechaISO: string,
): Promise<void> {
  const contract = barbaraLizaurIngestaHeader();
  const cells = barbaraLizaurIngestaCells(row, fechaISO);
  const { tab, live, rows } = await readIngestaLayout(ctx, barbaraLizaurIngestaTab());

  if (live.length > 0) {
    const present = new Set(live.map(columnNameKey));
    const missing = contract.filter((name) => !present.has(columnNameKey(name)));
    if (missing.length > 0) {
      throw new Error(`sheets_header_mismatch:${tab} missing (${missing.join(", ")})`);
    }
    const idIndex = live.findIndex((column) => columnNameKey(column) === "ID");
    if (idIndex >= 0 && rows.some((other) => (other[idIndex] ?? "") === cells.ID)) return;
  }

  const header = live.length > 0 ? live : contract;
  const width = toColLetters(header.length);
  const outRow = alignIngestaRow(header, cells);
  const targetRow = ingestaTargetRow(rows);
  // Pestaña recién creada (o con la fila 1 vacía): cabecera y fila en UNA
  // escritura, así el alta cuesta lo mismo que en una pestaña ya viva.
  if (live.length === 0 && targetRow === 2) {
    await updateRangeValues({
      ...ctx,
      range: `${a1Tab(tab)}!A1:${width}2`,
      values: [[...contract], outRow],
      valueInputOption: "RAW",
    });
    return;
  }
  if (live.length === 0) {
    // Fila 1 vacía pero con datos debajo: primero la cabecera, y la fila nueva
    // va DEBAJO de lo que ya hay (nunca encima de una fila con contenido).
    await updateRangeValues({
      ...ctx,
      range: `${a1Tab(tab)}!A1:${width}1`,
      values: [[...contract]],
      valueInputOption: "RAW",
    });
  }
  await updateRangeValues({
    ...ctx,
    range: `${a1Tab(tab)}!A${targetRow}:${width}${targetRow}`,
    values: [outRow],
    valueInputOption: "RAW",
  });
}

// Fetch seam for tests: inject a mock so unit tests never hit real network.
export type GoFetch = FetchLike;
export function setBarbaraLizaurFetch(fn: FetchLike | undefined): void {
  setSheetsFetch(fn);
}
export function resetBarbaraLizaurFetch(): void {
  resetSheetsFetch();
}

// La hoja de trabajo no tiene columna ID. La referencia se conserva en la
// columna de motivo para localizar la misma fila incluso si se reordena la hoja.
/**
 * La fila de la clínica tiene que decir QUÉ respondió el paciente, no que
 * respondió. El paso 2 manda campos cerrados (forma de pago, nómina, cuota) y
 * no una frase: sin esto la hoja sólo decía «Preguntas completadas» y la
 * clínica no podía ver si el paciente calificaba.
 */
export function resumenNavidad(row: LeadRow): string {
  const partes: string[] = [];
  if (row.forma_pago === "pago-unico") partes.push("Pago único");
  else if (row.forma_pago === "ahora-no") partes.push("Ahora no puede");
  else if (row.forma_pago === "mensualidades") {
    partes.push("Mensualidades");
    if (row.nomina === "si") partes.push("con nómina o aval");
    else if (row.nomina === "no") partes.push("sin nómina ni aval");
    if (row.cuota_mensual === "menos-150") partes.push("hasta 150 €/mes");
    else if (row.cuota_mensual === "150-400") partes.push("150-400 €/mes");
    else if (row.cuota_mensual === "mas-400") partes.push("más de 400 €/mes");
  }
  if (row.situacion) partes.push(row.situacion);
  return partes.length ? partes.join(" · ") : "Preguntas completadas";
}

async function updateNavidadLead(ctx: BarbaraWriteCtx, row: LeadRow, id: string): Promise<boolean> {
  const tab = SHEET_TAB_BARBARA_LIZAUR;
  const { header, rows } = await readTabGrid({ ...ctx, tab });
  if (!header.some((name) => name.trim())) return false;
  const [reason, name, phone, email] = BARBARA_LIZAUR_SHEET_HEADER.slice(1).map(
    (column) => header.findIndex((value) => columnNameKey(value) === columnNameKey(column)),
  );
  if ([reason, name, phone, email].includes(-1)) {
    throw new Error("sheets_header_mismatch:navidad");
  }
  const marker = `[${id}]`;
  const index = rows.findIndex((cells) =>
    cells[reason]?.endsWith(marker) && cells[name] === row.nombre &&
    (cells[phone] ?? "").replace(/\D/g, "") === row.telefono.replace(/\D/g, "") &&
    (cells[email] ?? "") === (row.email ?? ""),
  );
  if (index < 0) return false;
  if (row.step === 2) {
    const column = toColLetters(reason + 1);
    await updateRangeValues({
      ...ctx,
      range: `${a1Tab(tab)}!${column}${index + 2}`,
      values: [[`Navidad · ${resumenNavidad(row)} ${marker}`]],
      valueInputOption: "RAW",
    });
  }
  return true;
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

export const barbaraLizaurAdapter: LeadAdapter = {
  async persistLead(row: LeadRow, env: Env) {
    const navidad = isBarbaraNavidad(row.clinic, row.slug);
    const id = resolveBarbaraLizaurLeadId(row);
    // Explicit local/dev stub: SHEETS_MOCK=1 never touches Google.
    // Production Pages projects MUST NOT set this variable.
    if (env.SHEETS_MOCK === "1") return navidad ? { id, mocked: true } : undefined;
    const sheetId = BARBARA_LIZAUR_SHEET_ID_DEFAULT;
    const sa = serviceAccountFrom(env);
    const tab = SHEET_TAB_BARBARA_LIZAUR;
    const fetchFn = resolveSheetsFetch();
    const jwt = await createServiceAccountJwt(sa.clientEmail, sa.privateKey);
    const accessToken = await requestAccessToken(fetchFn, jwt);
    if (navidad) {
      if (await updateNavidadLead({ fetchFn, accessToken, sheetId }, row, id)) return { id };
      if (row.step === 2) throw new Error("lead_not_found");
    }
    // MISMA fecha en la cola y en la ingesta (un lead = un instante).
    const fechaISO = new Date().toISOString();
    // Pestaña del dueño: es la fuente de verdad. Si falla, el lead se pierde y
    // la petición responde 502 con el código (comportamiento sin cambios).
    await ensureHeaderAndAppend({
      fetchFn,
      accessToken,
      sheetId,
      tab,
      header: [...BARBARA_LIZAUR_SHEET_HEADER],
      row: leadRowToAppendValues(row, fechaISO),
    });
    // Dual-write best-effort a la consolidada `LEADS`: la pestaña del dueño YA
    // está escrita, así que un fallo aquí se registra y NUNCA pierde el lead ni
    // devuelve error al paciente.
    try {
      await appendBarbaraLizaurIngesta({ fetchFn, accessToken, sheetId }, row, fechaISO);
    } catch (err) {
      console.warn(BARBARA_LIZAUR_INGESTA_LOG_KEY, err);
    }
    return navidad ? { id } : undefined;
  },
};
