import type { Env, LeadAdapter, LeadRow, PersistResult } from "./base";
import { campaignLabel } from "../_lib/campanas";
import { formatKpCampaignDate } from "./kp-dental";
import {
  a1Tab,
  appendValuesRow,
  columnNameKey,
  createServiceAccountJwt,
  findRowIndexById,
  readTabGrid,
  updateRangeValues,
  requestAccessToken,
  resolveSheetsFetch,
  resetSheetsFetch,
  setSheetsFetch,
  toColLetters,
  type FetchLike,
} from "./sheets";

/** Max length for the UTM_CAMPAIGN column (utm_campaign, sanitized). */
export const GOI_CAMPAIGN_MAX_LENGTH = 120;

/**
 * Resolves the UTM_CAMPAIGN cell from a lead row. Pure: never throws, never
 * blocks the lead — absent/invalid utm_campaign resolves to "".
 */
export function resolveGoiCampaign(row: LeadRow): string {
  const raw = row.utms?.["utm_campaign"];
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return trimmed.slice(0, GOI_CAMPAIGN_MAX_LENGTH);
}

export const GOI_SHEET_ID_DEFAULT = "13UH-myAJHopT89n3OiAMpcLqub9jFEOmvrCvoqciB5Q";

/**
 * La ÚNICA pestaña de leads de GOI.
 *
 * Las pestañas de campaña anteriores y la antigua de trabajo quedaron
 * congeladas como respaldo: el adaptador no las escribe, no las lee y no las
 * borra. Todo lead nuevo, sea del slug que sea, entra en `LEADS`.
 */
/**
 * Última columna que se lee y se escribe: una más que el ancho vivo conocido,
 * porque el orden de la cabecera es de la clínica y cada valor va por nombre.
 */
const GOI_GRID_LAST_COLUMN = "AL";

export const GOI_SHEET_TAB_LEADS = "LEADS";

/**
 * Fila 1 EXACTA de `LEADS` (medida en vivo el 2026-12-05: 34 columnas, A..AH).
 *
 * Texto y orden literales del Sheet: no se renombra ni se reordena ninguna
 * columna viva. La escritura NO usa estas posiciones —todo se resuelve por
 * NOMBRE contra la fila 1 viva—; se declara para documentar la pestaña, para
 * fijarla en las pruebas y para que el ancho declarado no dependa de que la
 * hoja devuelva la fila 1 completa.
 *
 * La columna 26 está vacía en la hoja (el dueño dejó un hueco entre
 * `ANOTACIONES` y `ID`): se declara vacía tal cual, nunca con un nombre
 * inventado.
 */
export const GOI_LEADS_HEADER = [
  "FECHA",
  "NOMBRE",
  "TELEFONO",
  "EMAIL",
  "ORIGEN",
  "CAMPAÑA",
  "DETALLE",
  "ENVIO WHATSAPP",
  "MOTIVO DE CONSULTA",
  "INTENTO DE CONTACTO #1",
  "INTENTO DE CONTACTO #2",
  "INTENTO DE CONTACTO #3",
  "INTENTO DE CONTACTO #4",
  "FECHA CITA",
  "¿AGENDADO?",
  "RECORDATORIO 24H",
  "¿ACUDIÓ?",
  "¿COMPRÓ?",
  "¿COMPRÓ MÁS?",
  "FORMA DE PAGO",
  "OBSERVACIONES",
  "PRESUPUESTO (€)",
  "ACEPTADO (€)",
  "FACTURACIÓN (€)",
  "ESTADO",
  "ANOTACIONES",
  "",
  "ID",
  "SLUG",
  "UTM_SOURCE",
  "UTM_MEDIUM",
  "UTM_CAMPAIGN",
  "UTM_CONTENT",
  "UTM_TERM",
];

/**
 * Columnas que la app escribe, por NOMBRE. Las demás son de la clínica
 * (`MOTIVO DE CONSULTA`, `ESTADO`, `ENVIO WHATSAPP`, los intentos, la cita, los
 * recordatorios, los resultados, la forma de pago, los importes y las notas) y
 * la fila nueva las deja vacías para que las rellene el equipo.
 *
 * Es la lista que se busca en la fila 1 viva: si falta una, se escribe el resto
 * y se avisa con `GOI_LEADS_COLUMN_WARN_KEY`. Renombrar una columna de la
 * clínica no rompe el alta.
 */
export const GOI_LEADS_OWNED_COLUMNS = [
  "FECHA",
  "NOMBRE",
  "TELEFONO",
  "EMAIL",
  "ORIGEN",
  "CAMPAÑA",
  "DETALLE",
  "ID",
  "SLUG",
  "UTM_SOURCE",
  "UTM_MEDIUM",
  "UTM_CAMPAIGN",
  "UTM_CONTENT",
  "UTM_TERM",
];

/**
 * Marcador estable de columnas ausentes en la fila 1 de `LEADS`.
 *
 * Regla de la casa: perder el dato de una columna es malo, perder el alta es
 * peor. Con la cabecera viva se escribe lo que la hoja declare y queda este
 * aviso con la lista de nombres ausentes; nunca un 502. El único caso que sí
 * corta es una fila 1 vacía: sin ninguna columna donde alinear, seguir sería
 * desparramar el lead por columnas ajenas.
 */
export const GOI_LEADS_COLUMN_WARN_KEY = "goi_leads_columnas_faltantes";

/**
 * Aviso de un slug cuyo servicio no se puede deducir. El `ORIGEN` se escribe
 * con el slug tal cual en vez de inventar un servicio: una celda vacía se lee
 * como «no vino por nada» y un servicio inventado se lee como un dato.
 */
export const GOI_ORIGEN_WARN_KEY = "goi_origen_desconocido";

/**
 * ORIGEN por landing: el SERVICIO que vende la landing, igual que en las filas
 * migradas (`Implantes` · `Estética` · `Peques`).
 *
 * Están los slugs vivos y los retirados: un slug viejo sigue siendo un alta
 * válida y su servicio no cambia porque la URL ya no se publique. La campaña
 * concreta (Navidad, vuelta al cole) no es el servicio: va en `CAMPAÑA` /
 * `UTM_CAMPAIGN`, que es donde la clínica la lee.
 */
export const GOI_ORIGEN_POR_LANDING: Record<string, string> = {
  implantes: "Implantes",
  impl: "Implantes",
  estetica: "Estética",
  alineadores: "Estética",
  navidad: "Estética",
  peques: "Peques",
  ninos: "Peques",
  "niños": "Peques",
  "vuelta-cole": "Peques",
  "vuelta al cole": "Peques",
};

/**
 * Servicio de la landing para `ORIGEN`.
 *
 * `deducido: false` cuando el slug no permite saberlo (desconocido, retirado
 * fuera del catálogo o vacío): el llamador escribe el slug tal cual y avisa.
 */
export function goiOrigenDeLanding(slug: string | undefined): { origen: string; deducido: boolean } {
  const raw = String(slug ?? "").trim();
  const origen = GOI_ORIGEN_POR_LANDING[raw.toLowerCase()];
  if (origen) return { origen, deducido: true };
  // Sin servicio deducible: se escribe el slug tal cual (o "" si no hay slug),
  // nunca un servicio inventado.
  return { origen: raw, deducido: false };
}

const FNV_OFFSET_64 = 0xcbf29ce484222325n;
const FNV_PRIME_64 = 0x100000001b3n;
const UINT64_MASK = 0xffffffffffffffffn;

/** FNV-1a 64-bit → 16 lowercase hex chars. Sync, dependency-free, deterministic. */
function fnv1a64Hex(input: string): string {
  let hash = FNV_OFFSET_64;
  for (const ch of input) {
    hash ^= BigInt(ch.codePointAt(0) ?? 0);
    hash = (hash * FNV_PRIME_64) & UINT64_MASK;
  }
  return hash.toString(16).padStart(16, "0");
}

/**
 * ID de la fila GOI (columna ID = AB de `LEADS`).
 *
 * Regla: no hay un generador genérico de lead-id en el repo (dentalara y
 * sanchez usan `crypto.randomUUID`, acoplado a su flujo de 2 pasos), así que
 * en vez de dejar la columna vacía se deriva una huella **estable y
 * determinista** de la fila: `goi-` + 16 hex de FNV-1a 64 sobre el NUL-join de
 * (telefono, email, nombre, horario, slug, hijo) con la etiqueta de versión
 * `goi-lead-v1`. Mismo contenido ⇒ mismo ID (dedup de reintentos); contactos
 * distintos ⇒ IDs distintos. No depende de la fecha ni del aleatorio. El ID es
 * opaco: el hash nunca expone la PII en claro, pero SÍ es un hash sin sal de
 * datos de contacto (no usar como identificador de seguridad).
 *
 * Si la fila ya trae un `lead_id` explícito (mecanismo existente del repo) se
 * respeta tal cual (trim).
 */
export function resolveGoiLeadId(row: LeadRow): string {
  const explicit = (row.lead_id ?? "").trim();
  if (explicit) return explicit;
  const canonical = [
    "goi-lead-v1",
    row.telefono ?? "",
    row.email ?? "",
    row.nombre ?? "",
    row.horario ?? "",
    row.slug ?? "",
    row.hijo ?? "",
  ].join("\u0000");
  return `goi-${fnv1a64Hex(canonical)}`;
}

/**
 * Fórmula de la columna ENLACE WHATSAPP de las pestañas de campaña.
 *
 * GOI ya no la escribe (en `LEADS` no existe esa columna), pero KP comparte la
 * misma fórmula fila a fila y la importa de aquí: una sola definición para las
 * hojas que sí la tienen. El mensaje sale de `CONFIGURACION!B1` para que la
 * clínica lo edite sin tocar código, e `INDIRECT("D" & ROW())` resuelve el
 * teléfono de la fila destino, que no se conoce antes del append.
 */
export const WHATSAPP_LINK_FORMULA =
  '=HYPERLINK("https://api.whatsapp.com/send?phone=" & INDIRECT("D" & ROW()) & "&text=" & ENCODEURL(CONFIGURACION!$B$1) & "&app_absent=1"; "ENLACE WHATSAPP")';

/** Separador del texto legible de `DETALLE`: el de las pestañas de la clínica. */
const GOI_DETAIL_SEPARATOR = " · ";

/** Etiquetas legibles de las respuestas cerradas de los formularios. */
const GOI_HORARIO_LABELS: Record<string, string> = {
  manana: "Mañana",
  mediodia: "Mediodía",
  tarde: "Tarde",
};
const GOI_EDAD_LABELS: Record<string, string> = {
  "6-o-menos": "6 o menos",
  "7-o-mas": "7 o más",
};
const GOI_CUOTA_LABELS: Record<string, string> = {
  "menos-150": "menos de 150 €/mes",
  "150-400": "150-400 €/mes",
  "mas-400": "más de 400 €/mes",
};
const GOI_NOMINA_LABELS: Record<string, string> = { si: "sí", no: "no" };
const GOI_FORMA_PAGO_LABELS: Record<string, string> = {
  "pago-unico": "Pago único",
  mensualidades: "Mensualidades",
  "ahora-no": "Ahora no",
};

/**
 * `DETALLE` en texto legible: los campos extra que envió la landing, nunca JSON.
 *
 * El valor cerrado se traduce a su etiqueta; un valor desconocido se escribe tal
 * cual (nunca se descarta en silencio). Sin campos extra la celda queda vacía:
 * es la columna donde la clínica lee el motivo de la llamada. Lahera Dental
 * reutiliza esta misma función para su `LEADS`.
 */
export function goiLeadDetail(row: LeadRow): string {
  const parts: string[] = [];
  const add = (label: string, value: string | undefined, labels?: Record<string, string>): void => {
    const raw = (value ?? "").trim();
    if (!raw) return;
    parts.push(`${label}: ${labels?.[raw.toLowerCase()] ?? raw}`);
  };
  add("Motivo", row.consulta);
  add("Situación", row.situacion);
  add("Peque", row.hijo);
  add("Edad", row.edad, GOI_EDAD_LABELS);
  add("Horario", row.horario, GOI_HORARIO_LABELS);
  add("Cuota", row.cuota_mensual, GOI_CUOTA_LABELS);
  add("Nómina", row.nomina, GOI_NOMINA_LABELS);
  add("Forma de pago", row.forma_pago, GOI_FORMA_PAGO_LABELS);
  add("Documento", row.documento);
  return parts.join(GOI_DETAIL_SEPARATOR);
}

/** Solo los dígitos del teléfono (separadores visuales y `+` fuera). */
function phoneDigits(raw: string | undefined): string {
  return String(raw ?? "").replace(/\D/g, "");
}

/**
 * Teléfono en la forma que lee la clínica: `+34 6XX XXX XXX` cuando el número
 * es español (9 dígitos, con o sin el 34 delante). Un número de otro país se
 * escribe tal cual llegó: la app no inventa una lada que no conoce.
 */
export function goiPhoneDisplay(raw: string | undefined): string {
  const original = String(raw ?? "").trim();
  const digits = phoneDigits(original);
  const national = digits.length === 11 && digits.startsWith("34") ? digits.slice(2) : digits;
  if (!/^[6789]\d{8}$/.test(national)) return original;
  return `+34 ${national.slice(0, 3)} ${national.slice(3, 6)} ${national.slice(6)}`;
}

/**
 * Teléfono como texto para una celda `USER_ENTERED`.
 *
 * El apóstrofo inicial es una marca de ENTRADA de Sheets, no parte del dato: la
 * hoja lo consume y guarda el valor literal, así que el `+` y los ceros a la
 * izquierda no se pierden ni se reinterpretan como fórmula o número.
 */
export function goiPhoneCell(raw: string | undefined): string {
  const display = goiPhoneDisplay(raw);
  return display ? `'${display}` : "";
}

/**
 * Teléfono TAL CUAL llegó, como texto de una celda `USER_ENTERED`.
 *
 * `LEADS` es la pestaña donde la clínica trabaja y el teléfono es el dato que
 * usa para llamar: se guarda exactamente lo que envió el paciente (con su `+`,
 * sus espacios o sus ceros), sin reformatear ni completar la lada. El apóstrofo
 * es sólo la marca de entrada: la celda queda con el valor íntegro.
 */
export function goiPhoneTextCell(raw: string | undefined): string {
  const value = String(raw ?? "").trim();
  return value ? `'${value}` : "";
}

/**
 * Valores de la fila nueva de `LEADS`, indexados por NOMBRE de columna.
 *
 * La fila se alinea después contra la fila 1 viva, así que ni una columna nueva
 * de la clínica ni un hueco desparraman la escritura. `FECHA` es el instante de
 * entrada en hora de Madrid con la forma `dd/mm/yyyy hh:mm` (la misma regla de
 * lectura que las colas de campaña de KP y el `LEADS` de Bárbara Lizaur) y viaja
 * en `USER_ENTERED`, así que la hoja la guarda como fecha real. `ORIGEN` es el
 * servicio de la landing, `CAMPAÑA` el nombre legible de la campaña y
 * `UTM_CAMPAIGN` conserva el id crudo.
 */
export function goiLeadsCells(row: LeadRow, fechaISO = new Date().toISOString()): Record<string, string> {
  const utms = row.utms ?? {};
  const campaign = resolveGoiCampaign(row);
  return {
    // La hora con dos dígitos: en una hoja que lee la clínica, «1:49» parece
    // una errata al lado de «13:49».
    FECHA: formatKpCampaignDate(fechaISO).replace(/ (\d):/, " 0$1:"),
    NOMBRE: row.nombre ?? "",
    TELEFONO: goiPhoneTextCell(row.telefono),
    EMAIL: row.email ?? "",
    ORIGEN: goiOrigenDeLanding(row.slug).origen,
    CAMPAÑA: campaignLabel(campaign),
    DETALLE: goiLeadDetail(row),
    ID: resolveGoiLeadId(row),
    SLUG: row.slug ?? "",
    UTM_SOURCE: utms["utm_source"] ?? "",
    UTM_MEDIUM: utms["utm_medium"] ?? "",
    UTM_CAMPAIGN: campaign,
    UTM_CONTENT: utms["utm_content"] ?? "",
    UTM_TERM: utms["utm_term"] ?? "",
  };
}

interface GoiWriteCtx {
  fetchFn: FetchLike;
  accessToken: string;
  sheetId: string;
}

/** Índice de la fila 1 viva: nombre normalizado → primera columna (izquierda). */
function goiColumnIndex(live: string[]): Map<string, number> {
  const index = new Map<string, number>();
  live.forEach((name, i) => {
    const key = columnNameKey(name);
    // Manda la primera aparición del nombre: un bloque de cabecera duplicado a
    // la derecha no puede escribir la fila dos veces.
    if (key.length > 0 && !index.has(key)) index.set(key, i);
  });
  return index;
}

/** Fila del ancho vivo, con cada valor bajo el nombre de su columna. */
function alignGoiRow(live: string[], cells: Record<string, string>): string[] {
  const index = goiColumnIndex(live);
  const outRow = live.map(() => "");
  for (const [name, value] of Object.entries(cells)) {
    const column = index.get(columnNameKey(name));
    if (column !== undefined) outRow[column] = value;
  }
  return outRow;
}

/**
 * Alta en `LEADS`, la ÚNICA pestaña de leads.
 *
 * UNA lectura (la fila 1 viva) + UNA escritura (append acotado a `'LEADS'!A:<ancho
 * vivo>`): la fila se alinea por NOMBRE, así que una columna nueva o reordenada
 * de la clínica no desparrama el lead ni reescribe la cabecera del dueño.
 *
 * - Fila 1 vacía → se corta: no hay ninguna columna donde alinear y seguir
 *   sería escribir a ciegas.
 * - Columna de la app ausente → se escribe el resto y se avisa con
 *   `GOI_LEADS_COLUMN_WARN_KEY`; nunca un 502 por una cabecera renombrada.
 * - Slug sin servicio deducible → se escribe el slug como `ORIGEN` y se avisa
 *   con `GOI_ORIGEN_WARN_KEY`.
 * - Dedup por `ID`: el ID es determinista, así que un reintento del mismo lead
 *   no escribe una segunda fila.
 */
async function appendGoiLeads(ctx: GoiWriteCtx, row: LeadRow, fechaISO: string): Promise<void> {
  const tab = GOI_SHEET_TAB_LEADS;
  const { header: live, rows } = await readTabGrid({
    ...ctx,
    tab,
    lastColumn: GOI_GRID_LAST_COLUMN,
  });
  if (live.every((name) => name.trim() === "")) {
    throw new Error(`sheets_header_mismatch:${tab} empty header`);
  }
  const index = goiColumnIndex(live);
  const missing = GOI_LEADS_OWNED_COLUMNS.filter((name) => !index.has(columnNameKey(name)));
  if (missing.length > 0) console.warn(GOI_LEADS_COLUMN_WARN_KEY, missing);
  const origen = goiOrigenDeLanding(row.slug);
  if (!origen.deducido) console.warn(GOI_ORIGEN_WARN_KEY, row.slug ?? "");
  const cells = goiLeadsCells(row, fechaISO);
  const idIndex = index.get(columnNameKey("ID"));
  if (idIndex !== undefined) {
    const existing = await findRowIndexById({
      ...ctx,
      tab,
      leadId: cells.ID,
      idColumn: toColLetters(idIndex + 1),
    });
    if (existing !== null) return;
  }
  const outRow = alignGoiRow(live, cells);
  const targetRow = Math.max(lastGoiDataRow(live, rows) + 1, 2);
  const anchoredRange = `${a1Tab(tab)}!A${targetRow}:${toColLetters(live.length)}${targetRow}`;
  try {
    // Escritura ANCLADA en la columna A de la fila calculada. `values:append` no
    // ancla donde se le dice: busca el bloque de datos y añade donde lo
    // encuentra, así que en esta hoja escribía la fila entera una columna a la
    // derecha (el `ID` caía bajo `SLUG`). Se descubrió el 2026-12-05 con la
    // comprobación por columna del smoke; los leads escritos así quedaban con la
    // atribución corrida y sin `NOMBRE` en su columna.
    await updateRangeValues({
      ...ctx,
      range: anchoredRange,
      values: [outRow],
      valueInputOption: "USER_ENTERED",
    });
  } catch (error) {
    // Degradar antes que abortar: se pierde la alineación, no el paciente.
    console.warn(
      "goi_leads_append_respaldo",
      `${anchoredRange} rechazado (${String(error)}): se usa append`,
    );
    await appendValuesRow({
      ...ctx,
      tab,
      row: outRow,
      range: `${a1Tab(tab)}!A:${toColLetters(live.length)}`,
    });
  }
}

/**
 * Última fila con datos del alta, anclada en la columna `NOMBRE` de la cabecera
 * viva (1-based; 0 si no hay ninguna). Las filas de plantilla o de totales que
 * arrastre la pestaña no son leads y no deben empujar el alta al fondo.
 */
function lastGoiDataRow(live: string[], rows: string[][]): number {
  const anchor = goiColumnIndex(live).get(columnNameKey("NOMBRE")) ?? -1;
  const occupied = (cells: string[]) =>
    anchor >= 0
      ? String(cells[anchor] ?? "").trim().length > 0
      : cells.some((cell) => String(cell ?? "").trim().length > 0);
  let last = 0;
  rows.forEach((cells, index) => {
    if (occupied(cells)) last = index + 2;
  });
  return last;
}

// Fetch seam for tests: inject a mock so unit tests never hit real network.
export type GoFetch = FetchLike;

export function setGoiFetch(fn: FetchLike | undefined): void {
  setSheetsFetch(fn);
}
export function resetGoiFetch(): void {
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

export const goiAdapter: LeadAdapter = {
  async persistLead(row: LeadRow, env: Env): Promise<void | PersistResult> {
    // Explicit local/dev stub: SHEETS_MOCK=1 never touches Google.
    // Production Pages projects MUST NOT set this variable.
    // En mock no se escribe fila: sin fila no hay id que devolver (regla del
    // dueño: un id inventado es peor que ninguno).
    if (env.SHEETS_MOCK === "1") return undefined;
    const sheetId = GOI_SHEET_ID_DEFAULT;
    const sa = serviceAccountFrom(env);
    const fetchFn = resolveSheetsFetch();
    const jwt = await createServiceAccountJwt(sa.clientEmail, sa.privateKey);
    const accessToken = await requestAccessToken(fetchFn, jwt);
    const fechaISO = new Date().toISOString();
    // `LEADS` es la ÚNICA escritura: si falla, el lead se pierde y la petición
    // responde 502 (comportamiento de siempre). Ya no hay dual-write: sería el
    // mismo lead dos veces en la misma hoja.
    await appendGoiLeads({ fetchFn, accessToken, sheetId }, row, fechaISO);
    // El ID determinista que `goiLeadsCells` escribe en la columna ID: la
    // respuesta lo lleva para que el cliente no tenga que buscar la fila. Misma
    // función y misma fila ⇒ es exactamente el ID escrito, no un id nuevo.
    return { id: resolveGoiLeadId(row) };
  },
};
