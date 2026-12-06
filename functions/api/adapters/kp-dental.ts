import type { Env, LeadAdapter, LeadRow } from "./base";
import { WHATSAPP_LINK_FORMULA } from "./goi";
import { newIngestaHeader } from "../_lib/sheetAdmin";
import { campaignLabel } from "../_lib/campanas";
import { clinicSheet } from "../_lib/sheetContract";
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
 * Ingesta de KP Dental: una cola de campaña por sede, en la MISMA hoja.
 *
 * La hoja es la de la clínica (S4) y tiene una pestaña de campaña por landing,
 * las tres con la misma cabecera de 24 columnas A..X, la fórmula del enlace de
 * WhatsApp en `CONTACTO WHATSAPP` (F) y desplegables en ocho columnas:
 * `🟩 LEADS_MORATALAZ`, `⭕ LEADS_AVASTURIAS` y `LEADS_IMPLANTES` (el destino de
 * cualquier otro slug). El estándar de escritura está en
 * `docs/hojas-estandar.md` y manda sobre este archivo:
 *
 * - **Todo por NOMBRE.** Cada columna se resuelve contra la fila 1 VIVA de la
 *   pestaña (`FECHA ENTRADA`, `MÓVIL`, `CONTACTO WHATSAPP`…). Lo que la
 *   cabecera no declara no se escribe. Una cabecera vacía se rechaza con
 *   `sheets_header_mismatch:*` antes de tocar nada (no hay ninguna columna donde
 *   escribir y el lead queda copiado en el log y en el correo interno); una
 *   cabecera viva a la que le falta una columna se degrada a propósito: se
 *   escribe el resto y se avisa con `kp_dental_leads_columnas_faltantes`.
 * - **La fila se calcula.** Primera fila libre = última con `NOMBRE` más uno.
 *   Nada de `values.append`: con el tab formateado de punta a punta Google
 *   appendea detrás de la última fila CON FORMATO y el lead se va al fondo.
 * - **Cero formato, cero plantillas, nunca encima de una fórmula.** Sólo se
 *   rellena lo vacío; los desplegables se aplican como REGLA (nunca un valor),
 *   copiada de la fila de referencia para que un cambio allí propague.
 * - **La pestaña de campaña se lee legible**, la consolidada `LEADS` guarda los
 *   datos crudos (ISO, `tarde`). Ambas llevan el mismo ID.
 *
 * Coste por lead en la campaña: 3 peticiones —una lectura (cabecera + fila de
 * referencia + columna `NOMBRE`), una escritura de valores y una escritura de
 * reglas/texto—. El token no cuenta. La versión anterior leía 1.500 filas en
 * bloques de 200 (ocho peticiones por lead) y devolvía 502 en producción.
 */

/** Variable de entorno con la planilla de la clínica (S8). Sin default: se inyecta en Pages. */
export const KP_DENTAL_SHEET_ID_ENV = "SHEET_ID_KP_DENTAL";

/**
 * La hoja de KP, como el resto de las clínicas. El identificador no es un
 * secreto: sin compartir la hoja con la cuenta de servicio no da acceso.
 */
export const KP_DENTAL_SHEET_ID_DEFAULT = "1rx9kyOhd6Rv8gg_BVhO3S5zvN95HYpCjwMK6C3nOE4U";

/**
 * Pestaña por defecto de la clínica. Ya no la usa ninguna landing de KP:
 * el fallback de cualquier slug ausente, desconocido o futuro: un slug
 * inesperado NUNCA deja el lead sin cola.
 */
export const KP_DENTAL_TAB = "LEADS_IMPLANTES";

/** Pestaña de campaña de la sede de Moratalaz (`/moratalaz`). Nombre EXACTO del Sheet. */
export const KP_SHEET_TAB_MORATALAZ = "🟩 LEADS_MORATALAZ";

/** Pestaña de campaña de la sede de Av. de Asturias (`/av-asturias`). Nombre EXACTO del Sheet. */
export const KP_SHEET_TAB_AVASTURIAS = "⭕ LEADS_AVASTURIAS";

/**
 * Sedes de KP con segundo paso de financiación. Sus pestañas llevan las
 * columnas FORMA DE PAGO, NÓMINA y CUOTA MENSUAL, y el paso 1 devuelve el id
 * para que el paso 2 complete esa misma fila.
 */
export const KP_SEDES_CON_FINANCIACION = new Set(["moratalaz", "av-asturias"]);

/** Pestaña de campaña declarada por slug: sólo las sedes se mueven de `LEADS_IMPLANTES`. */
export const KP_TAB_BY_SLUG: Readonly<Record<string, string>> = {
  moratalaz: KP_SHEET_TAB_MORATALAZ,
  "av-asturias": KP_SHEET_TAB_AVASTURIAS,
};

/** Override por env de cada slug declarado (convención `SHEET_TAB_<CLINIC>_<CAMPAIGN>`). */
/**
 * Pestaña de campaña de un lead, por slug de la landing (S5).
 *
 * El dueño creó una pestaña de campaña por sede en la MISMA hoja. El slug es la
 * única señal fiable: el destino se resuelve así, en este orden:
 *
 * 1. El mapa `KP_TAB_BY_SLUG`.
 * 2. `LEADS_IMPLANTES` (por compatibilidad; ninguna landing de KP la usa ya).
 *
 * La pestaña vive en el código: ninguna variable de entorno puede redirigirla.
 *
 * El nombre se devuelve LITERAL: no se normaliza ni se compara por parecido, así
 * que un nombre mal escrito no cae en otra pestaña — la lectura falla con
 * `sheets_read_failed:tab_not_found` antes de escribir nada (ver
 * `readKpCampaignLayout`).
 */
export function resolveKpTab(slug: string | undefined): string {
  const key = (slug ?? "").trim();
  return KP_TAB_BY_SLUG[key] ?? KP_DENTAL_TAB;
}

/** Max length for the UTM_CAMPAIGN column (utm_campaign, sanitized). */
export const KP_CAMPAIGN_MAX_LENGTH = 120;

/** Etiquetas legibles de la financiación de Moratalaz (el formulario manda claves). */
export const FORMA_PAGO_LABEL: Readonly<Record<string, string>> = {
  "pago-unico": "Pago único",
  mensualidades: "Mensualidades",
  "ahora-no": "No puede invertir ahora",
};

export const CUOTA_LABEL: Readonly<Record<string, string>> = {
  "menos-150": "Menos de 150 €/mes",
  "150-400": "Entre 150 y 400 €/mes",
  "mas-400": "Más de 400 €/mes",
};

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
 * ID de la fila KP, mismo criterio que el de GOI: el repo no tiene un generador
 * genérico de lead-id, así que en vez de dejar la columna vacía se deriva una
 * huella **estable y determinista** de la fila: `kp-` + 16 hex de FNV-1a 64
 * sobre el NUL-join de (telefono, email, nombre, horario, slug) con la etiqueta
 * de versión `kp-lead-v1`. Mismo contenido ⇒ mismo ID (dedup de reintentos);
 * contactos distintos ⇒ IDs distintos. No depende de la fecha ni del azar. El
 * ID es opaco: el hash no expone la PII en claro, pero SÍ es un hash sin sal de
 * datos de contacto (no usar como identificador de seguridad).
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

/* -------------------------------------------------------------------------- *
 * Pestaña de campaña: valores legibles, por NOMBRE, sin tocar formato.
 *
 * El dueño añade y mueve columnas cuando quiere, así que aquí no hay plantilla:
 * el nombre vive en la fila 1 viva y lo único declarado es el VOCABULARIO que la
 * app sabe aportar y el que decide qué columnas llevan desplegable.
 * ------------------------------------------------------------------------ */

/** Columna que identifica al lead y ancla la búsqueda de la primera fila libre. */
export const KP_NAME_COLUMN_NAME = "NOMBRE";

/**
 * Alias del teléfono de contacto. Es el único dato que permite devolver la
 * llamada al lead, así que una cabecera sin ninguno de los dos se rechaza (ver
 * `readKpCampaignLayout`).
 */
export const KP_PHONE_COLUMN_NAMES = ["MÓVIL", "TELEFONO"] as const;

/** Columna del enlace de WhatsApp (la pestaña viva la llama `CONTACTO WHATSAPP`). */
export const KP_WHATSAPP_COLUMN_NAMES = ["CONTACTO WHATSAPP", "ENLACE WHATSAPP"] as const;

/** Columnas con la fecha de entrada (la pestaña viva la llama `FECHA ENTRADA`). */
export const KP_ENTERED_DATE_COLUMN_NAMES = [
  "FECHA ENTRADA",
  // Av. de Asturias rotuló su pestaña con "DE": sin este alias la fecha se
  // perdía en silencio, porque la escritura va por nombre y la columna no
  // aparecía.
  "FECHA DE ENTRADA",
  "FECHA",
] as const;

/** ¿La cabecera viva declara alguna de las formas conocidas de la fecha? */
export function tieneColumnaDeFecha(header: readonly string[]): boolean {
  // Espacios de más y mayúsculas no cuentan: el rótulo es del dueño.
  const norm = (n: string) => n.replace(/\s+/g, " ").trim().toUpperCase();
  const conocidas = (KP_ENTERED_DATE_COLUMN_NAMES as readonly string[]).map(norm);
  return header.some((name) => conocidas.includes(norm(name)));
}

/**
 * Columnas con desplegable. En cada una la app aplica la REGLA de validación,
 * nunca un valor: las opciones se leen de la fila de referencia (fila 2) del
 * mismo tab, así que un cambio allí propaga sin tocar código.
 */
export const KP_CAMPAIGN_DROPDOWN_COLUMNS = [
  "¿ AGENDADO ?",
  "RECORDATORIO DE ASISTENCIA 24 H",
  "RECORDATORIO DE ASISTENCIA 3 H",
  "¿ ACUDIÓ ?",
  "¿ COMPRÓ ?",
  "¿ COMPRÓ MÁS ?",
  "ESTADO",
  "MOTIVO DE ACTUALIZACIÓN - ESTADO DEL CLIENTE",
] as const;

/**
 * Techo del barrido de filas y de columnas en la ÚNICA lectura de la pestaña.
 * 2.000 filas es el límite del estándar (nada de bloques de 200); 40 columnas
 * cubren la cabecera viva de 24 y las que el dueño pueda añadir a la derecha
 * sin que el barrido crezca.
 */
export const KP_CAMPAIGN_SCAN_ROWS = 2000;
export const KP_CAMPAIGN_SCAN_LAST_COLUMN = toColLetters(40);

/** Formato de la fecha en la pestaña de campaña: `dd/mm/aaaa hh:mm`. */
export const KP_CAMPAIGN_DATE_PATTERN = "dd/mm/yyyy HH:mm";

/**
 * Reloj de pared de Madrid para la fecha de entrada. La hoja tiene UNA zona
 * horaria (`spreadsheetProperties.timeZone` = `Europe/Madrid`), así que la fecha
 * se escribe en esa hora, no en UTC ni en la del isolate.
 */
const MADRID_CLOCK = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Madrid",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/**
 * Instante → `dd/mm/yyyy HH:mm` en hora de Madrid. Se escribe con
 * `valueInputOption=USER_ENTERED`, así que Sheets guarda una fecha REAL (ordena
 * y filtra como fecha), no texto. Una fecha inválida resuelve a "" (nunca se
 * inventa un instante).
 */
export function formatKpCampaignDate(instant: string | Date): string {
  const date = instant instanceof Date ? instant : new Date(instant);
  if (Number.isNaN(date.getTime())) return "";
  const parts: Record<string, string> = {};
  for (const part of MADRID_CLOCK.formatToParts(date)) parts[part.type] = part.value;
  return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}`;
}

/** Etiqueta legible de la franja de llamada: el formulario manda `manana`, `mediodia`, `tarde`. */

/**
 * Valores que la app aporta a la pestaña de campaña, indexados por NOMBRE de
 * columna. Los nombres son los vivos de KP (`FECHA ENTRADA`, `MÓVIL`,
 * `CONTACTO WHATSAPP`) con sus alias canónicos: el escritor alinea contra la
 * fila 1 real y descarta lo que la cabecera no declare.
 *
 * Nada de `ID` ni de `UTM_*` aquí: la atribución vive en la consolidada `LEADS`
 * y el resto de la hoja (intentos, recordatorios, presupuesto, notas) es de la
 * clínica. `CONTACTO WHATSAPP` es una fórmula POR FILA (`INDIRECT("D" & ROW())`,
 * la misma de la hoja): la fila nueva no hereda formato, así que el enlace se
 * escribe solo. El teléfono entra como TEXTO para no perder el `+34`.
 *
 * `HORARIO PARA LLAMAR / MOTIVO DE CONSULTA` sigue vacía para Avenida de
 * Asturias y para el formulario general. Moratalaz sí recoge una calificación
 * cerrada de financiación en `situacion`, que se guarda aquí sin inventar ni
 * transformar respuestas.
 */
export function kpCampaignCells(
  row: LeadRow,
  fechaISO = new Date().toISOString(),
): Record<string, string> {
  const fecha = formatKpCampaignDate(fechaISO);
  const cells: Record<string, string> = {
    NOMBRE: row.nombre,
    EMAIL: row.email ?? "",
    // Clave estable de la fila: el paso 2 la usa para completarla sin
    // depender del móvil. Si la pestaña no tiene la columna, se descarta.
    ID: resolveKpLeadId(row),
  };
  for (const name of KP_ENTERED_DATE_COLUMN_NAMES) cells[name] = fecha;
  for (const name of KP_PHONE_COLUMN_NAMES) cells[name] = row.telefono;
  for (const name of KP_WHATSAPP_COLUMN_NAMES) cells[name] = WHATSAPP_LINK_FORMULA;
  if (row.slug === "moratalaz" && row.situacion) {
    cells["HORARIO PARA LLAMAR / MOTIVO DE CONSULTA"] = row.situacion;
  }
  // Financiación de las sedes de KP que tienen el segundo paso: cada respuesta
  // cerrada en su columna, para poder contar «cuántos tienen nómina» sin leer
  // una frase. Si la columna no existe en la fila 1 viva, el escritor la
  // descarta: nunca desplaza otras celdas.
  if (KP_SEDES_CON_FINANCIACION.has(row.slug ?? "")) {
    if (row.forma_pago) cells["FORMA DE PAGO"] = FORMA_PAGO_LABEL[row.forma_pago] ?? row.forma_pago;
    if (row.nomina) cells["NÓMINA"] = row.nomina === "si" ? "Sí" : "No";
    if (row.cuota_mensual) cells["CUOTA MENSUAL"] = CUOTA_LABEL[row.cuota_mensual] ?? row.cuota_mensual;
  }
  return cells;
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

/**
 * Marcador estable de columnas ausentes en la pestaña de campaña.
 *
 * Regla de la casa: una columna que la clínica renombra o borra NO puede tirar
 * el alta — se escribe todo lo demás por nombre y queda este aviso. Abortar deja
 * al paciente sin alta (el 502 real de Lahera).
 */
export const KP_LEADS_COLUMN_WARN_KEY = "kp_dental_leads_columnas_faltantes";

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
/**
 * Forma CRUDA de la fila de ingesta: las columnas conocidas de KP, por NOMBRE.
 *
 * `kpIngestaHeader()` es el vocabulario DECLARADO (base universal + los campos
 * de landing que las colas de KP capturan: hoy, motivo). La cabecera viva de la
 * pestaña puede traer columnas extra (la hoja medida añade
 * `NOMBRE Y EDAD DEL NIÑO`); por eso la fila se alinea por NOMBRE contra la
 * fila 1 viva y ninguna columna se resuelve por posición.
 *
 * La ingesta es la cola técnica: fecha ISO y los datos que realmente pregunta
 * cada landing. Avenida de Asturias deja la columna de detalle vacía; Moratalaz
 * guarda en ella la respuesta estructurada sobre nómina y cuota mensual.
 */
export function kpIngestaCells(
  row: LeadRow,
  fechaISO = new Date().toISOString(),
): Record<string, string> {
  const utms = row.utms ?? {};
  const campaign = resolveKpCampaign(row);
  return {
    ID: resolveKpLeadId(row),
    "FECHA ENTRADA": fechaISO,
    NOMBRE: row.nombre,
    "MÓVIL": row.telefono,
    EMAIL: row.email ?? "",
    // Ninguna landing de KP declara categoría: la app no se inventa taxonomía.
    SLUG: row.slug ?? "",
    UTM_SOURCE: utms["utm_source"] ?? "",
    UTM_MEDIUM: utms["utm_medium"] ?? "",
    UTM_CAMPAIGN: campaign,
    UTM_CONTENT: utms["utm_content"] ?? "",
    UTM_TERM: utms["utm_term"] ?? "",
    // `CAMPAÑA` (12.ª del contrato): el nombre legible del id de arriba, del
    // mapa compartido `_lib/campanas.ts`. Sin id no hay nada que enseñar.
    "CAMPAÑA": campaignLabel(campaign),
    "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA":
      row.slug === "moratalaz" ? row.situacion ?? "" : "",
    "NOMBRE Y EDAD DEL NIÑO": row.hijo ?? "",
  };
}

interface KpWriteCtx {
  fetchFn: FetchLike;
  accessToken: string;
  sheetId: string;
}

/** Columnas que la ingesta debe declarar en la fila 1 viva (vocabulario del contrato). */
function missingKpIngestaColumns(live: string[]): string[] {
  const present = new Set(live.map(columnNameKey));
  return kpIngestaHeader().filter((name) => !present.has(columnNameKey(name)));
}

/** Mapea las celdas conocidas bajo el nombre de su columna en la fila 1 viva. */
function alignKpIngestaRow(live: string[], cells: Record<string, string>): string[] {
  const byName = new Map(
    Object.entries(cells).map(([name, value]) => [columnNameKey(name), value]),
  );
  return live.map((col) => byName.get(columnNameKey(col)) ?? "");
}

/**
 * Primera fila libre de la ingesta: la última OCUPADA (fila 2 en adelante) más
 * uno. Cuenta cualquier celda con dato dentro del ancho leído, no sólo
 * `NOMBRE`: `LEADS` es la pestaña técnica de la app y una fila corrida (la que
 * dejó `values.append`, medida el 2026-11-08) también está ocupada, así que
 * nunca se escribe encima de ella. Con la pestaña ordenada el resultado es el
 * del estándar: última fila con `NOMBRE` más uno.
 */
export function kpIngestaTargetRow(rows: string[][]): number {
  let last = 1;
  rows.forEach((cells, index) => {
    if (cells.some((cell) => (cell ?? "").trim() !== "")) last = index + 2;
  });
  return Math.max(last + 1, 2);
}

/**
 * Dual-write a la ingesta `LEADS`.
 *
 * UNA lectura (fila 1 viva + filas hasta la 2.000 + columna `ID`) y UNA
 * escritura determinista con `values` en un rango explícito que empieza en A.
 * Nunca `values.append`: con la pestaña ya ocupada Google detecta su propia
 * "tabla" y arranca la escritura fuera de la columna A (medido: la fila cayó
 * en G y luego en N aunque la cabecera viva estaba en A..M).
 *
 * Sin duplicados en reintentos: el ID es determinista (`resolveKpLeadId`), así
 * que si el lead ya está en la columna `ID` no se vuelve a escribir (upstream
 * upsert por ID, mismo criterio que el raw de dentalara).
 */
async function appendKpIngesta(ctx: KpWriteCtx, row: LeadRow, fechaISO: string): Promise<void> {
  const tab = kpIngestaTab();
  const contract = kpIngestaHeader();
  const grid = await readTabGrid({
    ...ctx,
    tab,
    lastColumn: TAB_GRID_LAST_COLUMN,
  });
  const cells = kpIngestaCells(row, fechaISO);
  const live = grid.header.length > 0;
  if (live) {
    const missing = missingKpIngestaColumns(grid.header);
    if (missing.length > 0) {
      throw new Error(`sheets_header_mismatch:${tab} missing (${missing.join(", ")})`);
    }
    // Upsert por ID: un reintento del mismo lead no crea una segunda fila.
    const leadId = cells.ID;
    const idIndex = grid.header.findIndex((col) => columnNameKey(col) === "ID");
    if (idIndex >= 0 && grid.rows.some((other) => (other[idIndex] ?? "") === leadId)) return;
  }
  // Ancho y alineación contra la fila 1 viva; sin fila 1, contra el contrato.
  const header = live ? grid.header : contract;
  const width = toColLetters(header.length);
  const outRow = alignKpIngestaRow(header, cells);
  const targetRow = kpIngestaTargetRow(grid.rows);
  // Pestaña vacía: la cabecera del contrato y la fila van en UNA escritura, así
  // el alta cuesta lo mismo que en una pestaña ya viva.
  if (!live && targetRow === 2) {
    await updateRangeValues({
      ...ctx,
      range: `${a1Tab(tab)}!A1:${width}2`,
      values: [[...contract], outRow],
    });
    return;
  }
  if (!live) {
    // Fila 1 vacía pero con datos debajo: primero el contrato, y la fila nueva
    // va DEBAJO de lo que ya hay (nunca encima de una fila con contenido).
    await updateRangeValues({
      ...ctx,
      range: `${a1Tab(tab)}!A1:${width}1`,
      values: [[...contract]],
    });
  }
  await updateRangeValues({
    ...ctx,
    range: `${a1Tab(tab)}!A${targetRow}:${width}${targetRow}`,
    values: [outRow],
  });
}

/* --------------------------------------------------------------------------
 * Cola de campaña: UNA lectura, UNA escritura de valores, UNA de reglas.
 *
 * La lectura es `spreadsheets.get` con `includeGridData`: en una sola petición
 * trae la fila 1 (los nombres), la fila 2 (la REGLA de cada desplegable, no su
 * valor) y la columna `NOMBRE` hasta la 2.000, que es la que decide la primera
 * fila libre. Es la única forma de tener las tres cosas sin una petición por
 * cosa: el presupuesto es 3 y la variante de bloques de 200 devolvía 502.
 * ------------------------------------------------------------------------ */

/** Celda del grid: sólo los campos que la app usa (`fields` de la lectura). */
interface KpGridCell {
  userEnteredValue?: {
    stringValue?: string;
    numberValue?: number;
    boolValue?: boolean;
    formulaValue?: string;
  };
  dataValidation?: KpDataValidation;
}

/** Regla de desplegable tal como la devuelve la hoja (se copia, no se inventa). */
interface KpDataValidation {
  condition?: {
    type?: string;
    values?: Array<{ userEnteredValue?: string }>;
  };
  strict?: boolean;
  showCustomUi?: boolean;
  inputMessage?: string;
}

/** Layout vivo de la pestaña más la fila destino, resueltos por NOMBRE. */
interface KpCampaignLayout {
  /** gid numérico del tab (lo exigen GridRange/setDataValidation). */
  gid: number;
  /** Fila 1 viva: ancho, orden y qué columnas existen. */
  header: string[];
  /** Regla de desplegable de la fila de referencia (2), por índice de columna. */
  reference: Array<KpDataValidation | undefined>;
  /** Celdas que la fila destino YA tiene (dato o fórmula del dueño). */
  target: Array<KpGridCell | undefined>;
  /** Primera fila libre: última con `NOMBRE` más uno (nunca la 1). */
  targetRow: number;
  /** Filas leídas, necesarias para localizar el alta del paso 1. */
  rows: Array<Array<KpGridCell | undefined>>;
}

/** `fields` de la lectura: nombres, valores de la columna `NOMBRE` y reglas. */
const KP_CAMPAIGN_GRID_FIELDS =
  "sheets(properties(title,sheetId),data(rowData(values(userEnteredValue,dataValidation))))";

/** Texto de una celda del grid ("" si está vacía). Las fórmulas se ven como fórmula. */
function gridCellText(cell: KpGridCell | undefined): string {
  const value = cell?.userEnteredValue;
  if (!value) return "";
  if (typeof value.stringValue === "string") return value.stringValue;
  if (typeof value.numberValue === "number") return String(value.numberValue);
  if (typeof value.boolValue === "boolean") return String(value.boolValue);
  if (typeof value.formulaValue === "string") return value.formulaValue;
  return "";
}

/** True si la celda ya tiene contenido (dato, número, booleano o fórmula). */
function gridCellHasContent(cell: KpGridCell | undefined): boolean {
  return gridCellText(cell).trim() !== "";
}

/** True si la celda ya tiene una fórmula: escribir encima la borraría. */
function gridCellHasFormula(cell: KpGridCell | undefined): boolean {
  return typeof cell?.userEnteredValue?.formulaValue === "string";
}

/**
 * ÚNICA lectura de la pestaña de campaña: cabecera, fila de referencia con las
 * reglas de desplegable y columna `NOMBRE` en una sola petición.
 *
 * Falla en voz alta (código `sheets_*` → 502 en la ruta) cuando la cabecera no
 * sirve para colocar un lead: fila 1 vacía (no se adivina un layout). Una
 * cabecera viva sin columna de teléfono NO falla: el lead se escribe igual con
 * lo que la hoja permita y el aviso queda en el log.
 */
async function readKpCampaignLayout(ctx: KpWriteCtx, tab: string): Promise<KpCampaignLayout> {
  const range = `${a1Tab(tab)}!A1:${KP_CAMPAIGN_SCAN_LAST_COLUMN}${KP_CAMPAIGN_SCAN_ROWS}`;
  const url =
    `https://sheets.googleapis.com/v4/spreadsheets/${ctx.sheetId}` +
    `?includeGridData=true&ranges=${encodeURIComponent(range)}` +
    `&fields=${encodeURIComponent(KP_CAMPAIGN_GRID_FIELDS)}`;
  const res = await ctx.fetchFn(url, {
    headers: { Authorization: `Bearer ${ctx.accessToken}` },
  });
  if (!res.ok) throw new Error(`sheets_read_failed:${res.status}`);
  const json = (await res.json()) as {
    sheets?: Array<{
      properties?: { title?: string; sheetId?: number };
      data?: Array<{ rowData?: Array<{ values?: KpGridCell[] }> }>;
    }>;
  };
  // Búsqueda por TÍTULO exacto: un nombre mal escrito (emoji incluido) no
  // encuentra pestaña y falla aquí, antes de escribir en ninguna otra.
  const sheet = (json.sheets ?? []).find((entry) => entry?.properties?.title === tab);
  const gid = sheet?.properties?.sheetId;
  if (!sheet || typeof gid !== "number") throw new Error("sheets_read_failed:tab_not_found");
  const rowData = sheet.data?.[0]?.rowData ?? [];
  const header = (rowData[0]?.values ?? []).map((cell) => gridCellText(cell));
  const present = new Map<string, number>();
  header.forEach((name, index) => {
    const key = columnNameKey(name);
    if (key.length > 0 && !present.has(key)) present.set(key, index);
  });
  if (present.size === 0) {
    throw new Error(`sheets_header_mismatch:${tab} missing (header)`);
  }
  const phones = KP_PHONE_COLUMN_NAMES.filter((name) => present.has(columnNameKey(name)));
  // Ancla: `NOMBRE` (la última con nombre más uno) y, si la cabecera no lo
  // declara, el teléfono. NUNCA la columna del enlace: está llena de fórmulas.
  // Sin ninguno de los dos (cabecera viva pero sin nombre ni teléfono) el ancla
  // es la primera columna con nombre: la fila se coloca igual y la falta se
  // avisa en el alta (`placeKpCampaignLead`); nunca se aborta por una columna.
  const anchorName = [KP_NAME_COLUMN_NAME, ...phones].find((name) =>
    present.has(columnNameKey(name)),
  );
  const anchorIndex =
    anchorName !== undefined
      ? present.get(columnNameKey(anchorName))!
      : Math.min(...present.values());
  let last = 1;
  for (let index = 1; index < rowData.length; index++) {
    if (gridCellText(rowData[index]?.values?.[anchorIndex]).trim() !== "") last = index + 1;
  }
  const targetRow = Math.max(last + 1, 2);
  const reference = (rowData[1]?.values ?? []).map((cell) => cell?.dataValidation);
  const target = rowData[targetRow - 1]?.values ?? [];
  return { gid, header, reference, target, targetRow, rows: rowData.map((row) => row.values ?? []) };
}

/** Índices de las columnas de la pestaña que la app llama `names`. */
function kpColumnIndexes(header: string[], names: readonly string[]): number[] {
  const keys = new Set(names.map(columnNameKey));
  const seen = new Set<string>();
  const out: number[] = [];
  header.forEach((name, index) => {
    const key = columnNameKey(name);
    if (!keys.has(key)) return;
    // Sólo la PRIMERA aparición: un bloque de cabecera pegado a la derecha
    // repetía NOMBRE y CONTACTO WHATSAPP y la fila se escribía dos veces, en
    // columnas que la clínica no ve. Si el nombre se repite, manda el de la
    // izquierda.
    if (seen.has(key)) return;
    seen.add(key);
    out.push(index);
  });
  return out;
}

/** Run contiguo de columnas con valor: un único `values.batchUpdate` los cubre todos. */
interface KpValueRun {
  fromIndex: number;
  toIndex: number;
  values: string[];
}

/**
 * Celdas de VALOR a escribir: las columnas que la cabecera viva declara, con
 * dato y todavía vacías. Nunca la fila 1 (header), nunca una celda con fórmula o
 * dato del dueño, nunca el teléfono (va como texto exacto, ver
 * `kpCampaignTextRequests`).
 */
function kpCampaignValueRuns(
  layout: KpCampaignLayout,
  cells: Record<string, string>,
): KpValueRun[] {
  const byName = new Map(Object.entries(cells).map(([name, value]) => [columnNameKey(name), value]));
  const textColumns = new Set(KP_PHONE_COLUMN_NAMES.map(columnNameKey));
  const runs: KpValueRun[] = [];
  layout.header.forEach((name, index) => {
    const key = columnNameKey(name);
    if (key.length === 0) return; // columna sin nombre: es del dueño
    if (textColumns.has(key)) return; // el teléfono entra como stringValue
    const value = byName.get(key);
    if (value === undefined || value === "") return; // no la conocemos o no hay dato
    if (gridCellHasContent(layout.target[index])) return; // dato o fórmula: no se toca
    const last = runs[runs.length - 1];
    if (last && index === last.toIndex + 1) {
      last.toIndex = index;
      last.values.push(value);
    } else {
      runs.push({ fromIndex: index, toIndex: index, values: [value] });
    }
  });
  return runs;
}

/** GridRange de una celda (fila 1-based de la hoja, columna 0-based). */
function kpCellRange(gid: number, sheetRow: number, index: number): Record<string, number> {
  return {
    sheetId: gid,
    startRowIndex: sheetRow - 1,
    endRowIndex: sheetRow,
    startColumnIndex: index,
    endColumnIndex: index + 1,
  };
}

/**
 * Escritura 1 de 2 (valores): UN `values.batchUpdate` con los runs contiguos,
 * `USER_ENTERED` para que la fecha `dd/mm/yyyy HH:mm` quede como fecha REAL
 * (ordena y filtra) y no como texto. Sin `append` en ningún caso.
 */
async function writeKpCampaignValues(
  ctx: KpWriteCtx,
  layout: KpCampaignLayout,
  runs: KpValueRun[],
  writeTab: string,
): Promise<void> {
  const tab = a1Tab(writeTab);
  const row = layout.targetRow;
  const data = runs.map((run) => {
    const from = `${toColLetters(run.fromIndex + 1)}${row}`;
    const to = `${toColLetters(run.toIndex + 1)}${row}`;
    return {
      range: run.fromIndex === run.toIndex ? `${tab}!${from}` : `${tab}!${from}:${to}`,
      majorDimension: "ROWS",
      values: [run.values],
    };
  });
  const res = await ctx.fetchFn(
    `https://sheets.googleapis.com/v4/spreadsheets/${ctx.sheetId}/values:batchUpdate`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${ctx.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ valueInputOption: "USER_ENTERED", data }),
    },
  );
  if (!res.ok) throw new Error(`sheets_update_failed:${res.status}`);
}

/**
 * Escritura 2 de 2 (reglas y texto), todo en UN `spreadsheets.batchUpdate`:
 *
 * - El MÓVIL entra con `updateCells`/`stringValue` porque `USER_ENTERED`
 *   convertiría `+34600111222` en el número 34600111222 y el `+` se perdería (y
 *   con él el enlace de WhatsApp). `stringValue` guarda TEXTO exacto.
 * - Las ocho columnas con desplegable reciben la REGLA de la fila de referencia
 *   (mismas opciones, mismo `strict`): nunca un valor.
 *
 * Cero formato: no hay `userEnteredFormat` ni `numberFormat` en el payload.
 */
function kpCampaignRuleRequests(
  layout: KpCampaignLayout,
  row: LeadRow,
  tab = "",
): Array<Record<string, unknown>> {
  const requests: Array<Record<string, unknown>> = [];
  const phone = (row.telefono ?? "").trim();
  if (phone) {
    for (const index of kpColumnIndexes(layout.header, KP_PHONE_COLUMN_NAMES)) {
      // El móvil se escribe SIEMPRE, aunque la celda tenga algo: una fila sin
      // teléfono es un paciente al que no se puede llamar y, en el paso 2, una
      // fila que no se puede localizar («No encontramos tu candidatura»). La
      // fila destino es la primera sin `NOMBRE` (un paciente real siempre lo
      // tiene, así que aquí no se pisa el móvil de nadie), y lo que hubiera en
      // esa celda puede ser un resto que no se ve: en el incidente del
      // 2026-12-06 el API devolvía la celda como vacía y el alta se quedó sin
      // móvil igualmente. Dejar constancia permite cazar el resto si vuelve.
      if (gridCellHasContent(layout.target[index])) {
        console.warn(`kp_campaign_movil_reemplazado:${tab}`, gridCellText(layout.target[index]));
      }
      requests.push({
        updateCells: {
          range: kpCellRange(layout.gid, layout.targetRow, index),
          rows: [{ values: [{ userEnteredValue: { stringValue: row.telefono } }] }],
          fields: "userEnteredValue",
        },
      });
    }
  }
  for (const index of kpColumnIndexes(layout.header, KP_CAMPAIGN_DROPDOWN_COLUMNS)) {
    if (gridCellHasFormula(layout.target[index])) continue; // nunca sobre una fórmula
    const live = layout.reference[index];
    if (!live?.condition) continue; // la referencia no declara regla: no se inventa
    const rule: Record<string, unknown> = { condition: live.condition };
    if (typeof live.strict === "boolean") rule.strict = live.strict;
    if (typeof live.showCustomUi === "boolean") rule.showCustomUi = live.showCustomUi;
    if (typeof live.inputMessage === "string") rule.inputMessage = live.inputMessage;
    requests.push({
      setDataValidation: {
        range: kpCellRange(layout.gid, layout.targetRow, index),
        rule,
      },
    });
  }
  return requests;
}

/** Escritura 2 de 2: las reglas (y el texto del móvil) en una sola petición. */
async function writeKpCampaignRules(
  ctx: KpWriteCtx,
  requests: Array<Record<string, unknown>>,
): Promise<void> {
  const res = await ctx.fetchFn(
    `https://sheets.googleapis.com/v4/spreadsheets/${ctx.sheetId}:batchUpdate`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${ctx.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ requests }),
    },
  );
  if (!res.ok) throw new Error(`sheets_update_failed:${res.status}`);
}

/**
 * Coloca el lead en la pestaña de campaña con el presupuesto de 3 peticiones:
 *
 * 1. UNA lectura: nombres (fila 1), reglas de la fila de referencia (fila 2) y
 *    columna `NOMBRE` hasta la 2.000, que fija la primera fila libre.
 * 2. UNA escritura de valores (`values.batchUpdate`, `USER_ENTERED`): fecha
 *    real en hora de Madrid, franja legible, nombre, email y la fórmula del
 *    enlace de WhatsApp — sólo en celdas vacías.
 * 3. UNA escritura de reglas (`spreadsheets.batchUpdate`): el móvil como texto
 *    exacto y los desplegables de las ocho columnas con las opciones de la hoja.
 */

/* --------------------------------------------------------------------------
 * Paso 2 · la financiación completa la fila del paso 1.
 *
 * El paso 1 (continuar) ya dejó el contacto en la hoja para poder llamar aunque
 * la persona abandone. Cuando termina la pantalla de financiación, este segundo
 * envío NO crea otra fila: busca la del mismo móvil y escribe las tres columnas
 * cerradas. Si no encuentra la fila (alguien llegó directo a la pantalla), falla
 * con `lead_not_found` en vez de inventar un alta sin contacto.
 * ------------------------------------------------------------------------ */

/** Normaliza un móvil para comparar: sólo dígitos, sin prefijo internacional. */
function digitosTelefono(valor: string): string {
  const digitos = String(valor ?? "").replace(/\D/g, "");
  return digitos.replace(/^0034/, "").replace(/^34(?=\d{9}$)/, "");
}

async function updateKpFinancing(ctx: KpWriteCtx, row: LeadRow, tab: string): Promise<string | undefined> {
  const layout = await readKpCampaignLayout(ctx, tab);
  // Por ID: estable aunque el móvil se escriba con espacios o cambie de formato.
  const indiceId = layout.header.findIndex((nombre) => columnNameKey(nombre) === columnNameKey("ID"));
  const idBuscado = String(row.lead_id ?? "").trim();
  if (indiceId >= 0 && idBuscado) {
    for (let i = layout.rows.length - 1; i >= 0; i -= 1) {
      const valor = layout.rows[i]?.[indiceId]?.userEnteredValue;
      const texto = String(valor?.stringValue ?? valor?.formulaValue ?? valor?.numberValue ?? "").trim();
      if (texto === idBuscado) {
        await escribirFinanciacion(ctx, layout, tab, i + 1, row);
        return texto;
      }
    }
    // El alta trae id y la pestaña lo guarda: si ESA fila no está, no se busca
    // otra por teléfono. Completar por móvil la fila de otro paciente le pone a
    // alguien las respuestas de financiación de otra persona.
    throw new Error("lead_not_found");
  }
  // Sin id (o con una pestaña que no declara la columna ID, como la de
  // Av. de Asturias): el teléfono es el respaldo.
  const indiceTelefono = layout.header.findIndex((nombre) =>
    (KP_PHONE_COLUMN_NAMES as readonly string[]).includes(nombre),
  );
  if (indiceTelefono < 0) throw new Error("sheets_read_failed:phone_column_missing");
  const buscado = digitosTelefono(row.telefono);
  // De abajo arriba: el alta más reciente es la que interesa si el móvil se repite.
  let fila = -1;
  for (let i = layout.rows.length - 1; i >= 0; i -= 1) {
    const celda = layout.rows[i]?.[indiceTelefono];
    const valor = celda?.userEnteredValue;
    const texto = String(valor?.stringValue ?? valor?.formulaValue ?? valor?.numberValue ?? "");
    if (buscado && digitosTelefono(texto) === buscado) { fila = i + 1; break; }
  }
  if (fila < 1) throw new Error("lead_not_found");
  await escribirFinanciacion(ctx, layout, tab, fila, row);
  // El ID de la fila que se acaba de completar, leído de la hoja: ni se
  // recalcula ni se inventa (una fila vieja puede no tener ID y entonces no se
  // devuelve ninguno).
  if (indiceId < 0) return undefined;
  const celdaId = layout.rows[fila - 1]?.[indiceId]?.userEnteredValue;
  const textoId = String(
    celdaId?.stringValue ?? celdaId?.formulaValue ?? celdaId?.numberValue ?? "",
  ).trim();
  return textoId || undefined;
}

/** Escribe las cuatro celdas de financiación en la fila indicada (1-based). */
async function escribirFinanciacion(
  ctx: KpWriteCtx,
  layout: KpCampaignLayout,
  tab: string,
  fila: number,
  row: LeadRow,
): Promise<void> {
  const celdas = kpCampaignCells({ ...row, step: 2 }, new Date().toISOString());
  const datos: Array<{ range: string; values: string[][] }> = [];
  for (const nombre of ["HORARIO PARA LLAMAR / MOTIVO DE CONSULTA", "FORMA DE PAGO", "NÓMINA", "CUOTA MENSUAL"]) {
    const indice = layout.header.findIndex((columna) => columnNameKey(columna) === columnNameKey(nombre));
    if (indice < 0) continue;
    // `toColLetters` numera desde 1; el índice del header desde 0.
    const letra = toColLetters(indice + 1);
    datos.push({ range: `${a1Tab(tab)}!${letra}${fila}:${letra}${fila}`, values: [[celdas[nombre] ?? ""]] });
  }
  if (!datos.length) throw new Error("sheets_read_failed:financing_columns_missing");
  const res = await ctx.fetchFn(
    `https://sheets.googleapis.com/v4/spreadsheets/${ctx.sheetId}/values:batchUpdate`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${ctx.accessToken}`, "content-type": "application/json" },
      body: JSON.stringify({ valueInputOption: "RAW", data: datos }),
    },
  );
  if (!res.ok) throw new Error(`sheets_append_failed:${res.status}`);
}

async function placeKpCampaignLead(
  ctx: KpWriteCtx,
  row: LeadRow,
  fechaISO: string,
  tab: string,
): Promise<void> {
  const layout = await readKpCampaignLayout(ctx, tab);
  // La escritura va por NOMBRE: si la pestaña rota la columna de la fecha, el
  // dato se perdía sin queja (pasó con Av. de Asturias, "FECHA DE ENTRADA").
  // El lead se guarda igual, pero queda el rastro en el registro.
  if (!tieneColumnaDeFecha(layout.header)) {
    console.warn(`kp_campaign_sin_columna_fecha:${tab}`);
  }
  // Sin columna de teléfono el lead no se puede llamar de vuelta: se escribe el
  // resto (nombre, email, enlace) y queda el aviso, en vez de perder el alta.
  const columnas = new Set(layout.header.map(columnNameKey));
  const sinTelefono = KP_PHONE_COLUMN_NAMES.every((name) => !columnas.has(columnNameKey(name)));
  if (sinTelefono) {
    console.warn(KP_LEADS_COLUMN_WARN_KEY, [...KP_PHONE_COLUMN_NAMES]);
  }
  const runs = kpCampaignValueRuns(layout, kpCampaignCells(row, fechaISO));
  if (runs.length > 0) await writeKpCampaignValues(ctx, layout, runs, tab);
  const requests = kpCampaignRuleRequests(layout, row, tab);
  if (requests.length > 0) await writeKpCampaignRules(ctx, requests);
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
  async persistLead(row: LeadRow, env: Env) {
    // Pestaña de campaña de la SEDE del slug (una por landing, misma hoja).
    const tab = resolveKpTab(row.slug);
    // Explicit local/dev stub: SHEETS_MOCK=1 never touches Google.
    // Production Pages projects MUST NOT set this variable.
    if (env.SHEETS_MOCK === "1") {
      return undefined;
    }
    const sheetId = KP_DENTAL_SHEET_ID_DEFAULT;
    const sa = serviceAccountFrom(env);
    const fetchFn = resolveSheetsFetch();
    const jwt = await createServiceAccountJwt(sa.clientEmail, sa.privateKey);
    const accessToken = await requestAccessToken(fetchFn, jwt);
    const ctx: KpWriteCtx = { fetchFn, accessToken, sheetId };
    // MISMA fecha en la cola y en la ingesta (un lead = un instante).
    const fechaISO = new Date().toISOString();
    // Pestaña de campaña: primera fila libre, columnas por NOMBRE, 3 peticiones
    // y cero formato (ver `placeKpCampaignLead`). Es la fuente de verdad: si
    // falla, el lead se pierde y la petición responde 502 con el código.
    if (row.step === 2) {
      // Completa la financiación de la fila que dejó el paso 1 y devuelve SU id
      // (el que localizó la actualización, por `lead_id` o por teléfono).
      const idCompletado = await updateKpFinancing(ctx, row, tab);
      return idCompletado ? { id: idCompletado } : undefined;
    }
    await placeKpCampaignLead(ctx, row, fechaISO, tab);
    // Dual-write best-effort a la ingesta `LEADS`: la cola de campaña YA está
    // escrita, así que un fallo de la ingesta se registra y NUNCA pierde el
    // lead ni hace fallar la petición.
    try {
      await appendKpIngesta(ctx, row, fechaISO);
    } catch (err) {
      console.warn(KP_INGESTA_LOG_KEY, err);
    }
    // El ID del alta viaja al formulario: el paso 2 de Moratalaz lo manda de
    // vuelta para completar ESTA fila, sin buscarla por el móvil.
    return { id: resolveKpLeadId(row) };
  },
};
