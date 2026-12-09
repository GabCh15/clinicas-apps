import type { Env, LeadAdapter, LeadRow } from "./base";
import { campaignLabel } from "../_lib/campanas";
import { hojaDeClinica } from "../_lib/hojas";
import {
  columnNameKey,
  createServiceAccountJwt,
  escribirDetalle,
  escribirFilaAnclada,
  readTabGrid,
  requestAccessToken,
  resolveSheetsFetch,
  resetSheetsFetch,
  setSheetsFetch,
  TAB_GRID_LAST_COLUMN,
  type FetchLike,
} from "./sheets";

/**
 * Ingesta de KP Dental: UNA sola pestaña de leads, `LEADS`, con las 34 columnas
 * del estándar de la casa (`docs/hojas-estandar.md`). Las dos sedes
 * (`/moratalaz`, `/av-asturias`) escriben ahí, y la sede va en `DETALLE`:
 *
 *     Sede: Moratalaz · Forma de pago: Mensualidades · Nómina: Sí · Cuota: …
 *
 * Las pestañas por sede (`🟩 LEADS_MORATALAZ`, `⭕ LEADS_AVASTURIAS`) y la
 * consolidada técnica (`LEADS` de 12 columnas) quedan congeladas como
 * histórico: el adaptador no las lee, no las escribe y no las nombra.
 *
 * - **Un solo escritor.** Cada alta escribe UNA fila, una vez, en `LEADS`: un
 *   reintento del mismo lead no duplica la fila (dedup por `ID`).
 * - **Todo por NOMBRE**, contra la fila 1 VIVA. Lo que la cabecera no declara no
 *   se escribe y se avisa con `kp_dental_leads_columnas_faltantes`: una columna
 *   renombrada por la clínica NUNCA deja al paciente sin alta (el 502 real de
 *   Lahera). Una fila 1 vacía sí corta: no hay ninguna columna donde alinear.
 * - **La fila se calcula y se escribe anclada en A** (`escribirFilaAnclada`,
 *   nunca `values.append`): con el tab formateado de punta a punta `append`
 *   escribe la fila corrida una columna y el paso 2 ya no la encuentra.
 * - **Todo o nada por celda.** `FECHA` es una fecha REAL `dd/mm/aaaa hh:mm` en
 *   hora de Madrid (`USER_ENTERED`), `TELEFONO` viaja con el apóstrofo de texto
 *   de `USER_ENTERED` y las columnas de la clínica no se tocan.
 * - **El paso 2 completa SU fila por `ID`** (la pestaña del estándar la declara);
 *   el teléfono sólo es el respaldo cuando el alta no trae id.
 */

/**
 * La hoja de KP, como el resto de las clínicas. El identificador no es un
 * secreto: sin compartir la hoja con la cuenta de servicio no da acceso.
 */
export const KP_DENTAL_SHEET_ID_DEFAULT = "1rx9kyOhd6Rv8gg_BVhO3S5zvN95HYpCjwMK6C3nOE4U";

/**
 * La ÚNICA pestaña de leads de KP: las 34 columnas del estándar. La pestaña la
 * declara el contrato (`CLINIC_SHEETS` → `ingestaTab`) y aquí se nombra una sola
 * vez: las dos sedes escriben en ella y la sede viaja en `DETALLE`.
 */
export const KP_SHEET_TAB_LEADS = "LEADS";

/** Max length for the UTM_CAMPAIGN column (utm_campaign, sanitized). */
export const KP_CAMPAIGN_MAX_LENGTH = 120;

/**
 * Marcador estable de columnas ausentes en `LEADS`.
 *
 * Regla de la casa: una columna que la clínica renombra o borra NO puede tirar el
 * alta — se escribe todo lo demás por nombre y queda este aviso. Abortar deja al
 * paciente sin alta (el 502 real de Lahera).
 */
export const KP_LEADS_COLUMN_WARN_KEY = "kp_dental_leads_columnas_faltantes";

/** Marcador del respaldo: el PUT anclado falló y la fila se escribió con append. */
export const KP_LEADS_APPEND_WARN_KEY = "kp_dental_leads_append_respaldo";

/**
 * Columnas que la fila nueva necesita. Si la fila 1 viva no declara alguna, se
 * escribe el resto y se avisa (`KP_LEADS_COLUMN_WARN_KEY`): perder atribución es
 * malo, perder el paciente es peor.
 */
export const KP_LEADS_OWNED_COLUMNS = [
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
] as const;

/** Etiquetas legibles de la financiación (el formulario manda claves). */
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

const NOMINA_LABEL: Readonly<Record<string, string>> = {
  si: "Sí",
  no: "No",
};

/** Franjas de llamada: el formulario manda `manana`, `mediodia`, `tarde`. */
export const HORARIO_LABEL: Readonly<Record<string, string>> = {
  manana: "Mañana",
  mediodia: "Mediodía",
  tarde: "Tarde",
};

/**
 * La sede, como PRIMER label de `DETALLE`. Decisión del dueño (2026-12): no se
 * añade una columna 35 al estándar; se acepta que no se pueda filtrar por sede.
 */
export const KP_SEDE_LABEL: Readonly<Record<string, string>> = {
  moratalaz: "Sede: Moratalaz",
  "av-asturias": "Sede: Av. Asturias",
};

/**
 * Servicio de cada landing de KP (`ORIGEN`). Las dos sedes son landings de
 * implantes (su copy habla de la pérdida dental y de implantes): no es una
 * respuesta del paciente, es lo que la landing ofrece. Un slug sin servicio
 * declarado se escribe tal cual: nunca una celda vacía que parezca «sin origen».
 */
export const KP_ORIGEN_POR_LANDING: Readonly<Record<string, string>> = {
  moratalaz: "Implantes",
  "av-asturias": "Implantes",
  impl: "Implantes",
  implantes: "Implantes",
};

/** Etiqueta de la sede para `DETALLE` ("" si el slug no es una sede de KP). */
export function kpSedeEtiqueta(slug: string | undefined): string {
  return KP_SEDE_LABEL[(slug ?? "").trim().toLowerCase()] ?? "";
}

/** Servicio de la landing (`ORIGEN`); el slug crudo si no está declarado. */
export function kpOrigenDeLanding(slug: string | undefined): string {
  const raw = (slug ?? "").trim();
  if (!raw) return "";
  return KP_ORIGEN_POR_LANDING[raw.toLowerCase()] ?? raw;
}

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
 * ID de la fila KP, mismo criterio que el de GOI y Bárbara Lizaur: el repo no
 * tiene un generador genérico de lead-id, así que en vez de dejar la columna
 * vacía se deriva una huella **estable y determinista** de la fila: `kp-` + 16
 * hex de FNV-1a 64 sobre el NUL-join de (telefono, email, nombre, horario, slug)
 * con la etiqueta de versión `kp-lead-v1`. Mismo contenido ⇒ mismo ID (dedup de
 * reintentos); contactos distintos ⇒ IDs distintos. No depende de la fecha ni
 * del azar. El ID es opaco: el hash no expone la PII en claro, pero SÍ es un
 * hash sin sal de datos de contacto (no usar como identificador de seguridad).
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
 *
 * Es el formateador COMPARTIDO de las clínicas del estándar (GOI, Lahera,
 * Bárbara Lizaur y Trinidad lo importan de aquí): una sola regla de lectura.
 */
export function formatKpCampaignDate(instant: string | Date): string {
  const date = instant instanceof Date ? instant : new Date(instant);
  if (Number.isNaN(date.getTime())) return "";
  const parts: Record<string, string> = {};
  for (const part of MADRID_CLOCK.formatToParts(date)) parts[part.type] = part.value;
  return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}`;
}

/**
 * Teléfono como texto de una celda `USER_ENTERED`.
 *
 * El apóstrofo inicial es una marca de ENTRADA de Sheets, no parte del dato: la
 * hoja lo consume y guarda el valor íntegro, así que el `+` y los ceros a la
 * izquierda no se pierden ni se reinterpretan como número o fórmula.
 */
export function kpTelefonoCelda(raw: string | undefined): string {
  const value = String(raw ?? "").trim();
  return value ? `'${value}` : "";
}

/* -------------------------------------------------------------------------- *
 * `DETALLE`: la sede primero y después los `clave: valor` del formulario.
 * ------------------------------------------------------------------------ */

/** Separador de los datos de `DETALLE` (el mismo que usan las demás clínicas). */
const KP_DETAIL_SEPARATOR = " · ";

/** Etiqueta de un dato: el texto de antes de los dos puntos. */
function etiquetaDeDato(dato: string): string {
  const corte = dato.indexOf(":");
  return (corte < 0 ? dato : dato.slice(0, corte)).trim().toLowerCase();
}

/**
 * Cada `clave: valor` UNA sola vez, y gana el último.
 *
 * El formulario manda la respuesta cerrada de financiación en su campo **y**
 * dentro del texto libre de `situación` («… · Forma de pago: Pago único»), así
 * que la etiqueta salía dos veces en `DETALLE` (fila real de `LEADS`: «Sede:
 * Moratalaz · Forma de pago: Pago único · Forma de pago: Pago único»).
 *
 * Se parte por el separador porque un campo libre puede traer varios datos
 * dentro, y quedarse con el último es lo correcto: los campos cerrados se
 * añaden después del texto libre, así que el valor del campo —el que valida el
 * servidor— es el que se queda, y no la copia del texto.
 *
 * El resto de `DETALLE` no se toca: dos datos con etiquetas distintas (o dos
 * renglones que la clínica haya escrito a mano) siguen escribiéndose tal cual.
 */
function unaEtiquetaPorDato(partes: readonly string[]): string[] {
  const trozos = partes
    .flatMap((parte) => parte.split(KP_DETAIL_SEPARATOR))
    .map((dato) => dato.trim())
    .filter((dato) => dato.length > 0);
  const vistas = new Set<string>();
  const salida: string[] = [];
  for (let i = trozos.length - 1; i >= 0; i -= 1) {
    const etiqueta = etiquetaDeDato(trozos[i]);
    if (vistas.has(etiqueta)) continue;
    vistas.add(etiqueta);
    salida.unshift(trozos[i]);
  }
  return salida;
}

/**
 * `DETALLE` en texto legible: la SEDE como primer label y después los `clave:
 * valor` que el formulario haya mandado, con ` · ` de separador. Nunca JSON.
 *
 * El valor cerrado se traduce a su etiqueta (lo que lee una recepcionista); un
 * valor desconocido se escribe tal cual, nunca se descarta en silencio. Sin
 * datos, un lead de sede lleva al menos su sede (`Sede: Moratalaz`). Y cada
 * etiqueta aparece una sola vez por fila (`unaEtiquetaPorDato`).
 */
export function kpLeadDetail(row: LeadRow): string {
  const parts: string[] = [];
  const add = (label: string, value: string | undefined, labels?: Readonly<Record<string, string>>): void => {
    const raw = (value ?? "").trim();
    if (!raw) return;
    parts.push(`${label}: ${labels?.[raw.toLowerCase()] ?? raw}`);
  };
  const sede = kpSedeEtiqueta(row.slug);
  if (sede) parts.push(sede);
  add("Motivo", row.consulta);
  add("Situación", row.situacion);
  add("Horario de llamada", row.horario, HORARIO_LABEL);
  add("Forma de pago", row.forma_pago, FORMA_PAGO_LABEL);
  add("Nómina", row.nomina, NOMINA_LABEL);
  add("Cuota", row.cuota_mensual, CUOTA_LABEL);
  add("Peque", row.hijo);
  add("Edad", row.edad);
  add("Documento", row.documento);
  return unaEtiquetaPorDato(parts).join(KP_DETAIL_SEPARATOR);
}

/**
 * Lo que el paso 2 reescribe de `DETALLE`: la sede y las respuestas cerradas de
 * financiación. El resto de lo ya escrito (el motivo del paso 1, lo que la
 * clínica haya añadido a mano) se conserva.
 */
export const KP_DETALLE_PASO2_LABELS = ["sede", "forma de pago", "nómina", "cuota"] as const;

/**
 * `DETALLE` del paso 2: lo nuevo delante y, detrás, lo que ya estaba y no es de
 * financiación. Sin esto el paso 2 borraría lo que escribió el paso 1 (o lo que
 * la clínica anotó en esa celda), que es justo lo que no se puede perder.
 */
export function fusionarDetalleKp(existente: string, row: LeadRow): string {
  const nuevos = kpLeadDetail(row)
    .split(KP_DETAIL_SEPARATOR)
    .map((dato) => dato.trim())
    .filter((dato) => dato.length > 0)
    .filter((dato) =>
      (KP_DETALLE_PASO2_LABELS as readonly string[]).includes(etiquetaDeDato(dato)),
    );
  const pisadas = new Set(nuevos.map(etiquetaDeDato));
  const previos = String(existente ?? "")
    .split(KP_DETAIL_SEPARATOR)
    .map((dato) => dato.trim())
    .filter((dato) => dato.length > 0 && !pisadas.has(etiquetaDeDato(dato)));
  return [...nuevos, ...previos].join(KP_DETAIL_SEPARATOR);
}

/**
 * Valores de la fila nueva de `LEADS`, indexados por NOMBRE de columna (nunca
 * por posición): la fila se alinea después contra la fila 1 viva, así que una
 * columna nueva de la clínica no desparrama la escritura.
 *
 * `FECHA` es una fecha real en hora de Madrid; `TELEFONO` viaja como texto con
 * el apóstrofo de `USER_ENTERED`; `ORIGEN` es el servicio de la landing y
 * `CAMPAÑA` el nombre legible de la campaña, mientras `UTM_CAMPAIGN` conserva el
 * id crudo. Las columnas de la clínica (`ENVIO WHATSAPP`, `MOTIVO DE CONSULTA`,
 * intentos, estado, presupuesto…) no aparecen aquí: no escribirlas es lo que las
 * deja intactas.
 */
export function kpLeadsCells(
  row: LeadRow,
  fechaISO = new Date().toISOString(),
): Record<string, string> {
  const utms = row.utms ?? {};
  const campaign = resolveKpCampaign(row);
  return {
    FECHA: formatKpCampaignDate(fechaISO),
    NOMBRE: row.nombre ?? "",
    TELEFONO: kpTelefonoCelda(row.telefono),
    EMAIL: row.email ?? "",
    ORIGEN: kpOrigenDeLanding(row.slug),
    "CAMPAÑA": campaignLabel(campaign),
    DETALLE: kpLeadDetail(row),
    ID: resolveKpLeadId(row),
    SLUG: row.slug ?? "",
    UTM_SOURCE: utms["utm_source"] ?? "",
    UTM_MEDIUM: utms["utm_medium"] ?? "",
    UTM_CAMPAIGN: campaign,
    UTM_CONTENT: utms["utm_content"] ?? "",
    UTM_TERM: utms["utm_term"] ?? "",
  };
}

interface KpWriteCtx {
  fetchFn: FetchLike;
  accessToken: string;
  sheetId: string;
}

/** Índice de la fila 1 viva: nombre normalizado → primera columna (izquierda). */
function kpColumnIndex(live: string[]): Map<string, number> {
  const index = new Map<string, number>();
  live.forEach((name, i) => {
    const key = columnNameKey(name);
    // Manda la primera aparición del nombre: un bloque de cabecera duplicado a la
    // derecha no puede escribir la fila dos veces.
    if (key.length > 0 && !index.has(key)) index.set(key, i);
  });
  return index;
}

/** Fila del ancho vivo, con cada valor bajo el nombre de su columna. */
function alignKpRow(live: string[], cells: Record<string, string>): string[] {
  const index = kpColumnIndex(live);
  const outRow = live.map(() => "");
  for (const [name, value] of Object.entries(cells)) {
    const column = index.get(columnNameKey(name));
    if (column !== undefined) outRow[column] = value;
  }
  return outRow;
}

/** Cabecera viva de `LEADS`, o error si está vacía (no hay dónde alinear). */
async function readKpLeads(ctx: KpWriteCtx): Promise<{ header: string[]; rows: string[][] }> {
  const { header, rows } = await readTabGrid({
    ...ctx,
    tab: KP_SHEET_TAB_LEADS,
    lastColumn: TAB_GRID_LAST_COLUMN,
  });
  if (header.every((name) => name.trim() === "")) {
    throw new Error(`sheets_header_mismatch:${KP_SHEET_TAB_LEADS} empty header`);
  }
  return { header, rows };
}

/** Valor de una celda del grid leído como texto ("" si está vacía). */
function kpCellText(row: string[] | undefined, index: number): string {
  return String(row?.[index] ?? "").trim();
}

/**
 * Alta en `LEADS`, la ÚNICA pestaña de leads.
 *
 * UNA lectura (fila 1 viva + filas, para deduplicar y calcular la fila) y UNA
 * escritura anclada en A con `USER_ENTERED`:
 *
 * - dedup por `ID`: el ID es determinista, así que un reintento del mismo lead
 *   no escribe una segunda fila;
 * - por NOMBRE contra la fila viva, con aviso (nunca aborto) si el dueño
 *   renombró o borró una columna de la app;
 * - la fila se calcula (última con `NOMBRE` más uno), nunca `values.append`.
 */
async function appendKpLeads(ctx: KpWriteCtx, row: LeadRow, fechaISO: string): Promise<void> {
  const { header: live, rows } = await readKpLeads(ctx);
  const index = kpColumnIndex(live);
  const cells = kpLeadsCells(row, fechaISO);
  const missing = KP_LEADS_OWNED_COLUMNS.filter((name) => !index.has(columnNameKey(name)));
  if (missing.length > 0) {
    console.warn(KP_LEADS_COLUMN_WARN_KEY, missing);
  }
  const idIndex = index.get(columnNameKey("ID"));
  if (idIndex !== undefined && rows.some((other) => kpCellText(other, idIndex) === cells.ID)) {
    return;
  }
  await escribirFilaAnclada({
    ...ctx,
    tab: KP_SHEET_TAB_LEADS,
    header: live,
    rows,
    valores: alignKpRow(live, cells),
    warningKey: KP_LEADS_APPEND_WARN_KEY,
  });
}

/* --------------------------------------------------------------------------
 * Paso 2 · la financiación completa la fila del paso 1.
 *
 * El paso 1 (continuar) ya dejó el contacto en la hoja para poder llamar aunque
 * la persona abandone. Cuando termina la pantalla de financiación, este segundo
 * envío NO crea otra fila: localiza la del paso 1 por su `ID` y reescribe
 * `DETALLE` con las respuestas cerradas, conservando lo que ya estaba. Si no
 * encuentra la fila (alguien llegó directo a la pantalla), falla con
 * `lead_not_found` en vez de inventar un alta sin contacto.
 * ------------------------------------------------------------------------ */

/** Normaliza un móvil para comparar: sólo dígitos, sin prefijo internacional. */
function digitosTelefono(valor: string): string {
  const digitos = String(valor ?? "").replace(/\D/g, "");
  return digitos.replace(/^0034/, "").replace(/^34(?=\d{9}$)/, "");
}

/** Alias del teléfono: la pestaña viva lo llama `TELEFONO`; `MÓVIL` es histórico. */
const KP_PHONE_COLUMN_NAMES = ["TELEFONO", "MÓVIL"] as const;

/**
 * Fila (1-based de la hoja) del alta del paso 1, por `ID` y con el teléfono como
 * respaldo. `null` si no está.
 *
 * Con id, se busca SÓLO por id: completar por móvil la fila de otro paciente le
 * pondría a alguien las respuestas de financiación de otra persona. Sin id (o
 * con una cabecera que no declara la columna `ID`), el móvil es la llave.
 */
function filaDelPaso1(
  header: string[],
  rows: string[][],
  row: LeadRow,
  index: Map<string, number>,
): { fila: number; idIndex: number | undefined } | null {
  const idIndex = index.get(columnNameKey("ID"));
  const idBuscado = String(row.lead_id ?? "").trim();
  if (idIndex !== undefined && idBuscado) {
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      if (kpCellText(rows[i], idIndex) === idBuscado) return { fila: i + 2, idIndex };
    }
    return null;
  }
  const phoneIndex = KP_PHONE_COLUMN_NAMES.map((name) => index.get(columnNameKey(name))).find(
    (column) => column !== undefined,
  );
  if (phoneIndex === undefined) throw new Error("sheets_read_failed:phone_column_missing");
  const buscado = digitosTelefono(row.telefono);
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (buscado && digitosTelefono(kpCellText(rows[i], phoneIndex)) === buscado) {
      return { fila: i + 2, idIndex };
    }
  }
  return null;
}

/**
 * Reescribe `DETALLE` de la fila del paso 1 con las respuestas de financiación.
 * Devuelve el `ID` de esa fila (el de la hoja, no uno recalculado: una fila
 * vieja puede no tener ID y entonces no se devuelve ninguno).
 */
async function updateKpFinancing(ctx: KpWriteCtx, row: LeadRow): Promise<string | undefined> {
  const { header, rows } = await readKpLeads(ctx);
  const index = kpColumnIndex(header);
  const encontrada = filaDelPaso1(header, rows, row, index);
  if (!encontrada) throw new Error("lead_not_found");
  const idDeLaFila =
    encontrada.idIndex !== undefined
      ? kpCellText(rows[encontrada.fila - 2], encontrada.idIndex) || undefined
      : undefined;
  const detalle = index.get(columnNameKey("DETALLE"));
  if (detalle === undefined) {
    // Sin la columna no hay dónde escribir la financiación: se avisa y el alta
    // sigue su curso (nunca un 404 por una cabecera renombrada).
    console.warn(KP_LEADS_COLUMN_WARN_KEY, ["DETALLE"]);
    return idDeLaFila;
  }
  const previo = String(rows[encontrada.fila - 2]?.[detalle] ?? "");
  const fusionado = fusionarDetalleKp(previo, { ...row, step: 2 });
  // La celda del `DETALLE` y su nota salen del mismo helper que en el alta: el
  // paso 2 completa el `DETALLE` sin pasar por la escritura de la fila, y así no
  // hay forma de escribir la una y olvidar la otra.
  await escribirDetalle({
    ...ctx,
    tab: KP_SHEET_TAB_LEADS,
    header,
    fila: encontrada.fila,
    texto: fusionado,
    valueInputOption: "RAW",
  });
  return idDeLaFila;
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
    // Explicit local/dev stub: SHEETS_MOCK=1 never touches Google.
    // Production Pages projects MUST NOT set this variable.
    if (env.SHEETS_MOCK === "1") {
      return undefined;
    }
    // La hoja sale de la MISMA puerta que el resto (`hojaDeClinica`). El `??`
    // solo satisface al tipo: esta clínica está en `hojasPorDefecto`, así que
    // sin variable ya devuelve su constante (y la no-deriva la vigila
    // `tests/hojas-resolucion.test.ts`).
    const sheetId = hojaDeClinica("kp-dental", env) ?? KP_DENTAL_SHEET_ID_DEFAULT;
    const sa = serviceAccountFrom(env);
    const fetchFn = resolveSheetsFetch();
    const jwt = await createServiceAccountJwt(sa.clientEmail, sa.privateKey);
    const accessToken = await requestAccessToken(fetchFn, jwt);
    const ctx: KpWriteCtx = { fetchFn, accessToken, sheetId };
    if (row.step === 2) {
      // Completa la fila que dejó el paso 1 y devuelve SU id.
      const idCompletado = await updateKpFinancing(ctx, row);
      return idCompletado ? { id: idCompletado } : undefined;
    }
    // MISMA fecha en toda la fila (un lead = un instante).
    const fechaISO = new Date().toISOString();
    // `LEADS` es la ÚNICA pestaña y la ÚNICA escritura: si falla, el lead se
    // pierde y la petición responde 502 con el código.
    await appendKpLeads(ctx, row, fechaISO);
    // El ID del alta viaja al formulario: el paso 2 de las sedes lo manda de
    // vuelta para completar ESTA fila, sin buscarla por el móvil.
    return { id: resolveKpLeadId(row) };
  },
};
