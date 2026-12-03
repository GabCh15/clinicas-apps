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
 * Bárbara Lizaur: UNA sola pestaña de leads, `LEADS`, con la cabecera de 34
 * columnas que ya usa la clínica (medida en vivo el 2/12/2026). Las pestañas por
 * campaña (`LEADS_IMPLANTES`) quedan congeladas como histórico.
 *
 * La fila se alinea por NOMBRE contra la fila 1 viva a través del alias que
 * traduce el vocabulario viejo (`BARBARA_LIZAUR_COLUMN_ALIASES`): la app declara
 * los nombres de siempre y manda la hoja. Si la fila 1 no declara una columna
 * que la fila necesita, la escritura se corta (`sheets_header_mismatch`) en vez
 * de inventar una posición.
 *
 * La fila nueva lleva la identidad, el bloque técnico (`ID`, `SLUG`, `UTM_*`) y
 * `ESTADO = NUEVO`; el resto de columnas son de la clínica y no se escriben.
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
 * Vocabulario de la app: los nombres con los que Bárbara Lizaur escribe su
 * identidad. NO son los de la fila 1 viva de `LEADS`: se traducen con
 * `BARBARA_LIZAUR_COLUMN_ALIASES` antes de tocar la hoja.
 */
export const BARBARA_LIZAUR_SHEET_HEADER = [
  "FECHA ENTRADA",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
];

/**
 * Alias del vocabulario viejo → nombres de la fila 1 viva de `LEADS`. Sin este
 * puente `FECHA ENTRADA` o `MÓVIL` no encuentran su columna y el dato se pierde
 * en silencio. El resto de columnas ya coincide por nombre.
 */
export const BARBARA_LIZAUR_COLUMN_ALIASES: Record<string, string> = {
  "FECHA ENTRADA": "FECHA",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA": "MOTIVO DE CONSULTA",
  "MÓVIL": "TELEFONO",
  "CONTACTO WHATSAPP": "ENLACE WHATSAPP",
  // La columna pasó de llamarse QUÉ PIDE a ORIGEN el 2/12/2026. Las dos caen en
  // la misma clave, así que la app escribe igual con el nombre viejo o el nuevo.
  "QUÉ PIDE": "ORIGEN",
};

/**
 * Clave canónica de una columna: un nombre viejo y su equivalente vivo caen en
 * la misma clave, así que un alias o un nombre vivo resuelven igual.
 */
export function barbaraLizaurColumnKey(name: string): string {
  const key = columnNameKey(name);
  return BARBARA_LIZAUR_COLUMN_ALIASES[key] ?? key;
}

export const BARBARA_LIZAUR_SHEET_ID_DEFAULT = "1tRX9rQcv_PAuEDti8ulGhbRnqq0JSPW1qVld-7KXqF0";

/**
 * La ÚNICA pestaña de leads que escribe el adaptador. `LEADS_IMPLANTES` queda
 * congelada: no se le escribe, no se le lee y no se borra.
 */
export const SHEET_TAB_BARBARA_LIZAUR = "LEADS";

/**
 * Cabecera de destino: las 34 columnas de `LEADS`, en su orden. Sólo se usa
 * cuando la pestaña nace por código; con la hoja viva manda su fila 1.
 */
export const BARBARA_LIZAUR_LEADS_HEADER = [
  "FECHA", "MOTIVO DE CONSULTA", "NOMBRE", "TELEFONO", "EMAIL", "ORIGEN", "CAMPAÑA",
  "DETALLE", "INTENTO DE CONTACTO #1", "INTENTO DE CONTACTO #2", "INTENTO DE CONTACTO #3",
  "INTENTO DE CONTACTO #4", "ENLACE WHATSAPP", "FECHA CITA", "¿AGENDADO?",
  "RECORDATORIO DE ASISTENCIA 24H", "RECORDATORIO DE ASISTENCIA 3H", "¿ACUDIÓ?",
  "¿COMPRÓ?", "¿COMPRÓ MÁS?", "OBSERVACIONES", "PRESUPUESTO (€)", "ACEPTADO (€)",
  "FACTURACIÓN (€)", "ESTADO", "OBSERVACIONES POST PRESUPUESTO", "ACTUALIZACIÓN SEMANAL",
  "ID", "SLUG", "UTM_SOURCE", "UTM_MEDIUM", "UTM_CAMPAIGN", "UTM_CONTENT", "UTM_TERM",
];

/**
 * Columnas que la fila nueva NECESITA. Si la fila 1 viva no las declara, la
 * escritura se corta con `sheets_header_mismatch`: un lead que falla a la vista
 * es mejor que un lead desparramado en otra columna.
 */
export const BARBARA_LIZAUR_LEADS_REQUIRED = [
  "FECHA", "MOTIVO DE CONSULTA", "NOMBRE", "TELEFONO", "EMAIL",
  "ID", "SLUG", "UTM_SOURCE", "UTM_MEDIUM", "UTM_CAMPAIGN", "UTM_CONTENT", "UTM_TERM",
];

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
      ? "Pendiente de responder"
      : row.horario ?? "",
    row.nombre,
    row.telefono,
    row.email ?? "",
  ];
}

/* --------------------------------------------------------------------------
 * Piezas que dejó la ingesta y que este adaptador YA NO ejecuta.
 *
 * `LEADS` es ahora la pestaña ÚNICA, así que la escritura de ingesta se retiró:
 * sería el mismo lead dos veces en la misma hoja. Se conservan la clave de log y
 * el nombre declarado por el contrato (`CLINIC_SHEETS` → `ingestaTab`, vía
 * `clinicSheet`) para que nada que importe este módulo se rompa; el bloque
 * técnico (`ID`, `SLUG`, `UTM_*`) lo escribe el escritor primario, que reutiliza
 * `barbaraLizaurIngestaCells` para no inventar fuentes nuevas.
 * ------------------------------------------------------------------------ */

/** Clave de log de la antigua escritura de ingesta (ya no se ejecuta). */
export const BARBARA_LIZAUR_INGESTA_LOG_KEY = "barbara_lizaur_leads_ingesta_error";

/** Nombre de la ingesta: SIEMPRE el declarado en el contrato, nunca un literal local. */
export function barbaraLizaurIngestaTab(): string {
  const declared = clinicSheet("barbara-lizaur")?.ingestaTab;
  if (!declared) throw new Error("barbara_lizaur_ingesta_tab_not_declared");
  return declared;
}

/** Cabecera canónica del contrato (12 columnas): ya NO es la de destino. */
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

/**
 * Valores de la fila nueva de `LEADS`, indexados por NOMBRE canónico: la
 * identidad del vocabulario viejo (fecha legible, motivo), `ESTADO` en `NUEVO`
 * al crear, y el bloque técnico con los MISMOS resolutores que usaba la ingesta
 * (`ID`, `SLUG` y los cinco UTMs). Las columnas de la clínica no aparecen aquí:
 * no escribirlas es lo que las deja intactas.
 */
/**
 * Enlace de WhatsApp de la fila, con el número del propio paciente. La hoja de
 * la clínica ya usa esta fórmula fila a fila; la app la replica al crear.
 * Separador `;`: la hoja está en locale español. Con coma la fórmula entra y
 * queda como `#ERROR!`, que es peor que no tener enlace porque parece roto.
 */
export function barbaraLizaurWhatsappFormula(telefono: string): string {
  const digitos = String(telefono ?? "").replace(/\D/g, "");
  const numero = digitos.startsWith("34") ? digitos : "34" + digitos;
  return `=HYPERLINK("https://wa.me/${numero}";"ENLACE WHATSAPP")`;
}

/**
 * Escribe SOLO las columnas de la app en la fila nueva, agrupando las que son
 * contiguas. Nunca la fila entera: eso pisaría la fórmula del enlace de WhatsApp
 * y las columnas de la clínica.
 */
async function escribirColumnasPropias(
  ctx: BarbaraWriteCtx,
  tab: string,
  targetRow: number,
  header: string[],
  cells: Record<string, string>,
): Promise<void> {
  const claves = new Set(Object.keys(cells).map(barbaraLizaurColumnKey));
  const indices = header
    .map((columna, indice) => ({ indice, propia: claves.has(barbaraLizaurColumnKey(columna)) }))
    .filter((x) => x.propia)
    .map((x) => x.indice);
  if (!indices.length) return;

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
}

/** Varias celdas en UNA petición: menos cuota y menos ventanas a medias. */
async function batchUpdateValues(
  ctx: BarbaraWriteCtx,
  data: Array<{ range: string; values: string[][] }>,
  valueInputOption: "RAW" | "USER_ENTERED",
): Promise<void> {
  const res = await ctx.fetchFn(
    `https://sheets.googleapis.com/v4/spreadsheets/${ctx.sheetId}/values:batchUpdate`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${ctx.accessToken}`, "content-type": "application/json" },
      body: JSON.stringify({ valueInputOption, data }),
    },
  );
  if (!res.ok) {
    const texto = await res.text();
    throw new Error(`sheets_update_failed:${res.status}:${texto.slice(0, 160)}`);
  }
}

/** Pestaña de respaldo: misma forma que `LEADS`, solo lo que trae el lead. */
export const BARBARA_LIZAUR_LEADS_BACKUP = "LEADS_BACKUP";

/** Las columnas del respaldo: las de la app, nunca las de la clínica. */
export function respaldoBarbaraLizaurCells(
  row: LeadRow,
  fechaISO = new Date().toISOString(),
): Record<string, string> {
  return barbaraLizaurLeadsCells(row, fechaISO);
}

/**
 * Qué pide el paciente, derivado de la ruta cuando el formulario no lo pregunta.
 * El slug ya dice a qué vino: no es una respuesta del paciente, es el servicio
 * que la landing ofrece, y eso es mejor que una celda vacía.
 */
/**
 * Qué vino a pedir el paciente, por landing. NO es el slug: el slug nombra la
 * campaña o la promo («navidad»), y eso ya vive en `CAMPAÑA`. Aquí va el
 * servicio, que es lo que la clínica necesita para preparar la llamada.
 *
 * Si una landing no vende un servicio único, no se inventa: manda lo que
 * respondió el paciente.
 */
export const BARBARA_LIZAUR_SERVICIO_POR_LANDING: Record<string, string> = {
  impl: "Implantes",
  implantes: "Implantes",
  // La promo de Navidad es de implantes: el adorno es la campaña, no el servicio.
  navidad: "Implantes",
  "navidad-preguntas": "Implantes",
};

export function barbaraLizaurQuePide(row: LeadRow): string {
  const delSlug = BARBARA_LIZAUR_SERVICIO_POR_LANDING[String(row.slug ?? "").trim()];
  return delSlug ?? row.situacion ?? "";
}

export function barbaraLizaurLeadsCells(
  row: LeadRow,
  fechaISO = new Date().toISOString(),
): Record<string, string> {
  const [fecha, motivo, nombre, telefono, email] = leadRowToAppendValues(row, fechaISO);
  const technical = barbaraLizaurIngestaCells(row, fechaISO);
  return {
    FECHA: fecha,
    // `MOTIVO DE CONSULTA` es de la clínica y la app no la escribe. Lo que sí
    // sabemos —la jornada que pidió el paciente— va a `DETALLE`, una línea por
    // dato y con etiqueta, para que se lea de un vistazo.
    DETALLE: motivo
      ? isBarbaraNavidad(row.clinic, row.slug)
        ? `Estado: ${motivo}`
        : `Horario de llamada: ${motivo}`
      : "",
    NOMBRE: nombre,
    TELEFONO: telefono,
    EMAIL: email,
    // Lo que el paciente venía buscando y de qué anuncio vino: es la
    // atribución que antes sólo vivía en la pestaña técnica.
    ORIGEN: barbaraLizaurQuePide(row),
    "CAMPAÑA": technical["CAMPAÑA"],
    // `ESTADO` NO se escribe: la hoja tiene desplegable estricto y `NUEVO` no
    // está entre sus opciones, así que Google descarta el valor en silencio.
    // El estado lo pone la clínica cuando empieza a trabajar la fila.
    ID: technical.ID,
    SLUG: technical.SLUG,
    UTM_SOURCE: technical.UTM_SOURCE,
    UTM_MEDIUM: technical.UTM_MEDIUM,
    UTM_CAMPAIGN: technical.UTM_CAMPAIGN,
    UTM_CONTENT: technical.UTM_CONTENT,
    UTM_TERM: technical.UTM_TERM,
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
 * Crea `LEADS`. Reutiliza el constructor de `sheetAdmin`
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

/** Layout de `LEADS`: fila 1 viva, filas de datos y la pestaña realmente usada. */
interface IngestaLayout {
  tab: string;
  live: string[];
  rows: string[][];
}

/**
 * Layout de `LEADS` en UNA lectura del grid.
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

/**
 * Mapea las celdas conocidas bajo el nombre de su columna en la fila 1 viva, con
 * los alias aplicados en los dos sentidos (clave canónica).
 */
function alignIngestaRow(live: string[], cells: Record<string, string>): string[] {
  const byName = new Map(
    Object.entries(cells).map(([name, value]) => [barbaraLizaurColumnKey(name), value]),
  );
  return live.map((column) => byName.get(barbaraLizaurColumnKey(column)) ?? "");
}

/** Primera fila libre: la última OCUPADA (fila 2 en adelante) más uno. */
/**
 * Fila donde va el lead nuevo: debajo de la última que tiene NOMBRE.
 *
 * No vale «debajo de la última con algo»: la columna del enlace de WhatsApp es
 * una fórmula replicada hasta el final de la hoja, así que la última fila con
 * contenido es la 1048 y escribir debajo sale de la grilla (400
 * INVALID_ARGUMENT). El nombre sí dice dónde acaba la gente de verdad.
 */
function ingestaTargetRow(rows: string[][], header: string[]): number {
  const indiceNombre = header.findIndex(
    (columna) => barbaraLizaurColumnKey(columna) === barbaraLizaurColumnKey("NOMBRE"),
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
 * Escritura primaria de `LEADS`, la ÚNICA pestaña de leads.
 *
 * UNA lectura (cabecera + filas) y UNA escritura con `values` en un rango
 * explícito que empieza en A: la fila se alinea por NOMBRE contra la fila 1 viva,
 * así que ni una columna nueva de la clínica desparrama el lead ni se reescribe
 * la cabecera del dueño. `valueInputOption=RAW` guarda el `+34…` como texto
 * exacto (TELEFONO es TEXT) sin que la hoja lo reinterprete.
 *
 * Dedup por `ID`: el ID es determinista, así que un reintento del mismo lead no
 * escribe una segunda fila.
 */
async function appendBarbaraLizaurLeads(
  ctx: BarbaraWriteCtx,
  row: LeadRow,
  fechaISO: string,
): Promise<void> {
  const cells = barbaraLizaurLeadsCells(row, fechaISO);
  const { tab, live, rows } = await readIngestaLayout(ctx, SHEET_TAB_BARBARA_LIZAUR);
  const header = live.length > 0 ? live : [...BARBARA_LIZAUR_LEADS_HEADER];
  if (live.length > 0) {
    const present = new Set(header.map(barbaraLizaurColumnKey));
    const missing = BARBARA_LIZAUR_LEADS_REQUIRED.filter((name) => !present.has(name));
    // Un nombre que falta NO puede tirar el lead entero: se escribe todo lo que
    // la hoja declare y se avisa de lo que no. Perder la atribución es malo;
    // perder el paciente es peor.
    if (missing.length > 0) {
      console.warn(`${BARBARA_LIZAUR_INGESTA_LOG_KEY}_columnas_faltantes`, missing.join(", "));
    }
    const idIndex = header.findIndex((column) => barbaraLizaurColumnKey(column) === "ID");
    if (idIndex >= 0 && rows.some((other) => (other[idIndex] ?? "") === cells.ID)) return;
  }

  const width = toColLetters(header.length);
  const outRow = alignIngestaRow(header, cells);
  const targetRow = ingestaTargetRow(rows, header);

  // Solo se escribe lo que la app sabe. La fila entera NO: pisaría la fórmula
  // del enlace de WhatsApp y las columnas de la clínica con celdas vacías.
  const soloMias = header
    .map((columna, indice) => ({ columna, indice }))
    .filter(({ columna }) => Object.keys(cells).some((k) => barbaraLizaurColumnKey(k) === barbaraLizaurColumnKey(columna)))
    .map(({ indice }) => ({
      range: `${a1Tab(tab)}!${toColLetters(indice + 1)}${targetRow}`,
      values: [[outRow[indice] ?? ""]],
    }));

  // Pestaña recién creada (o con la fila 1 vacía): cabecera primero.
  if (live.length === 0) {
    await updateRangeValues({
      ...ctx,
      range: `${a1Tab(tab)}!A1:${width}1`,
      values: [[...header]],
      valueInputOption: "RAW",
    });
  }
  await escribirColumnasPropias(ctx, tab, targetRow, header, cells);

  // El enlace de WhatsApp lo pone la propia hoja: una fórmula por fila que
  // siempre está ahí. La app no la escribe, así no la pisa ni la duplica.

  await escribirRespaldoBarbaraLizaur(ctx, row, fechaISO);
}

/**
 * Red de seguridad: cada lead se copia a `LEADS_BACKUP` tal como llega, sin las
 * columnas de la clínica. Si alguien borra una fila de `LEADS`, la copia sigue
 * ahí con lo que sabíamos al entrar.
 *
 * Best-effort a propósito: un fallo del respaldo no puede costar el alta. Si la
 * pestaña no existe se avisa y se sigue.
 */
async function escribirRespaldoBarbaraLizaur(
  ctx: BarbaraWriteCtx,
  row: LeadRow,
  fechaISO: string,
): Promise<void> {
  try {
    // Lectura sin efectos: el respaldo nunca crea la pestaña. Si no está, se
    // avisa y el alta sigue igual.
    const { header: live, rows } = await readTabGrid({ ...ctx, tab: BARBARA_LIZAUR_LEADS_BACKUP });
    if (live.length === 0 || !live.some((c) => c.trim())) {
      console.warn(`${BARBARA_LIZAUR_INGESTA_LOG_KEY}_backup`, "la pestaña de respaldo no tiene cabecera");
      return;
    }
    const celdas = respaldoBarbaraLizaurCells(row, fechaISO);
    const indiceId = live.findIndex((c) => barbaraLizaurColumnKey(c) === "ID");
    if (indiceId >= 0 && rows.some((otra) => (otra[indiceId] ?? "") === celdas.ID)) return;
    const outRow = alignIngestaRow(live, celdas);
    const targetRow = rows.length + 2;
    await updateRangeValues({
      ...ctx,
      range: `${a1Tab(BARBARA_LIZAUR_LEADS_BACKUP)}!A${targetRow}:${toColLetters(live.length)}${targetRow}`,
      values: [outRow],
      valueInputOption: "RAW",
    });
  } catch (err) {
    console.warn(`${BARBARA_LIZAUR_INGESTA_LOG_KEY}_backup`, err);
  }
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
  const lineas: string[] = [];
  if (row.forma_pago === "pago-unico") lineas.push("Forma de pago: Pago único");
  else if (row.forma_pago === "ahora-no") lineas.push("Forma de pago: Ahora no puede");
  else if (row.forma_pago === "mensualidades") {
    lineas.push("Forma de pago: Mensualidades");
    if (row.nomina === "si") lineas.push("Nómina o aval: Sí");
    else if (row.nomina === "no") lineas.push("Nómina o aval: No");
    if (row.cuota_mensual === "menos-150") lineas.push("Cuota: hasta 150 €/mes");
    else if (row.cuota_mensual === "150-400") lineas.push("Cuota: 150-400 €/mes");
    else if (row.cuota_mensual === "mas-400") lineas.push("Cuota: más de 400 €/mes");
  }
  if (row.situacion) lineas.push(`Comentario: ${row.situacion}`);
  return lineas.length ? lineas.join("\n") : "Preguntas completadas";
}

async function updateNavidadLead(ctx: BarbaraWriteCtx, row: LeadRow, id: string): Promise<boolean> {
  const tab = SHEET_TAB_BARBARA_LIZAUR;
  const { header, rows } = await readTabGrid({ ...ctx, tab });
  if (!header.some((name) => name.trim())) return false;
  const buscar = (nombre: string) =>
    header.findIndex((value) => barbaraLizaurColumnKey(value) === barbaraLizaurColumnKey(nombre));
  // La fila se busca por la columna `ID`, que es para lo que existe. El marcador
  // `[bl-…]` que se metía en `DETALLE` era un apaño de cuando la hoja no tenía
  // dónde guardar el id; ahora eso es ruido en la celda que lee la clínica.
  const [iId, reason, name, phone, email] = ["ID", "DETALLE", "NOMBRE", "TELEFONO", "EMAIL"].map(buscar);
  if ([reason, name, phone].includes(-1)) {
    console.warn(`${BARBARA_LIZAUR_INGESTA_LOG_KEY}_navidad_columnas`, "faltan columnas para completar el paso 2");
    return false;
  }
  const digitos = (v: string) => String(v ?? "").replace(/\D/g, "");
  const index = rows.findIndex((cells) => {
    const mismoId = iId >= 0 && (cells[iId] ?? "").trim() === id;
    const mismoPaciente =
      cells[name] === row.nombre &&
      digitos(cells[phone] ?? "") === digitos(row.telefono) &&
      (email < 0 || (cells[email] ?? "") === (row.email ?? ""));
    return mismoId || mismoPaciente;
  });
  if (index < 0) return false;
  if (row.step === 2) {
    const column = toColLetters(reason + 1);
    await updateRangeValues({
      ...ctx,
      range: `${a1Tab(tab)}!${column}${index + 2}`,
      values: [[resumenNavidad(row)]],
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
    const fetchFn = resolveSheetsFetch();
    const jwt = await createServiceAccountJwt(sa.clientEmail, sa.privateKey);
    const accessToken = await requestAccessToken(fetchFn, jwt);
    if (navidad) {
      if (await updateNavidadLead({ fetchFn, accessToken, sheetId }, row, id)) return { id };
      if (row.step === 2) throw new Error("lead_not_found");
    }
    // MISMA fecha en todas las celdas del lead (un lead = un instante).
    const fechaISO = new Date().toISOString();
    // `LEADS` es la ÚNICA pestaña de leads y la escritura primaria: si falla, el
    // lead se pierde y la petición responde 502 (comportamiento sin cambios).
    // La antigua escritura de ingesta a la misma pestaña se retira: sería el
    // mismo lead dos veces en la misma hoja.
    await appendBarbaraLizaurLeads({ fetchFn, accessToken, sheetId }, row, fechaISO);
    return navidad ? { id } : undefined;
  },
};
