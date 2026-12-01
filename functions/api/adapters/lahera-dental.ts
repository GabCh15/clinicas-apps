/**
 * Adaptador de leads de Laheradental (Carlet, Valencia) — T6 de
 * odd/tasks/lahera-dental.md (S4).
 *
 * La hoja de la clínica tiene UNA sola pestaña de trabajo, `LEADS`, y su fila 1
 * está medida en vivo: 34 columnas, de `FECHA` a `UTM_TERM`. Cada alta escribe
 * UNA fila con lo que la app sabe del lead:
 *
 *  - identidad y contacto (`FECHA`, `MOTIVO DE CONSULTA`, `NOMBRE`, `TELEFONO`,
 *    `EMAIL`), el servicio legible (`QUÉ PIDE`), la campaña (`CAMPAÑA`) y el
 *    detalle de los campos extra de la landing (`DETALLE`);
 *  - el `ENLACE WHATSAPP` (fórmula por fila) y el estado de entrada (`ESTADO`);
 *  - la atribución (`ID`, `SLUG` y los cinco `UTM_*`).
 *
 * El resto de columnas (intentos de contacto, cita, recordatorios, ¿ACUDIÓ?,
 * ¿COMPRÓ?, presupuestos, observaciones y actualización semanal) son de la
 * clínica: la app las deja vacías y nunca las lee.
 *
 * Regla de la casa: NADA por posición. Se lee la fila 1 viva (una sola lectura,
 * una fila) y cada valor se coloca bajo su NOMBRE. Si la fila 1 no declara una
 * columna que la app aporta, la escritura NO se hace a medias: falla con
 * `sheets_header_mismatch` en vez de perder un dato en silencio. Por el mismo
 * motivo la app tampoco crea la pestaña: su cabecera es de la clínica.
 *
 * Presupuesto: una lectura de la fila 1 + un append (dos peticiones a Sheets y,
 * como mucho, tres contando el token). El paso de preguntas busca el ID del
 * alta y solo actualiza DETALLE en esa misma fila.
 *
 * El ID de la hoja NO se inventa: es el que entregó el dueño. Si la constante se
 * queda vacía, el alta se NIEGA aquí en voz alta y el guardarraíl va antes del
 * stub `SHEETS_MOCK` a propósito: un lead que no se guarda no es un éxito, ni en
 * local.
 */
import { campaignLabel } from "../_lib/campanas";
import { ingestaId } from "../_lib/ingestaCanonica";
import type { Env, LeadAdapter, LeadRow, PersistResult } from "./base";
import { formatKpCampaignDate } from "./kp-dental";
import { goiLeadDetail, goiPhoneCell, goiWhatsappCell, resolveGoiCampaign } from "./goi";
import {
  a1Tab,
  appendValuesRow,
  columnNameKey,
  createServiceAccountJwt,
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

/** Hoja de cálculo de Laheradental, entregada por el dueño. */
export const LAHERA_DENTAL_SHEET_ID = "1uVF-k7fEGRcvWmUTMK9o6HusdmPIPn61Sntg7wEop-o";

/**
 * Pestaña de trabajo de la clínica. Es la ÚNICA de la hoja: aquí vive a la vez
 * la cola operativa y la atribución técnica, así que no hay dual-write.
 */
export const SHEET_TAB_LAHERA_DENTAL = "LEADS";

/**
 * Fila 1 EXACTA de `LEADS` (medida en vivo: 34 columnas, A..AH).
 *
 * Texto y orden literales del Sheet: no se renombra ni se reordena ninguna
 * columna viva. La escritura NO usa estas posiciones —todo se resuelve por
 * NOMBRE contra la fila 1 viva—; se declara para documentar la pestaña y para
 * que las pruebas la fijen contra la hoja medida.
 */
export const LAHERA_DENTAL_SHEET_HEADER = [
  "FECHA",
  "MOTIVO DE CONSULTA",
  "NOMBRE",
  "TELEFONO",
  "EMAIL",
  "QUÉ PIDE",
  "CAMPAÑA",
  "DETALLE",
  "INTENTO DE CONTACTO #1",
  "INTENTO DE CONTACTO #2",
  "INTENTO DE CONTACTO #3",
  "INTENTO DE CONTACTO #4",
  "ENLACE WHATSAPP",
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
  "ID",
  "SLUG",
  "UTM_SOURCE",
  "UTM_MEDIUM",
  "UTM_CAMPAIGN",
  "UTM_CONTENT",
  "UTM_TERM",
];

/**
 * Columnas que la app escribe por nombre. Las demás son de la clínica (intentos,
 * cita, recordatorios, resultados, presupuestos, notas y actualización semanal)
 * y se dejan vacías.
 *
 * Es la lista que se exige en la fila 1 viva: son los valores que esta escritura
 * aporta, así que si falta uno la fila no se escribe. Renombrar una columna de
 * la clínica no rompe el alta.
 */
export const LAHERA_DENTAL_OWNED_COLUMNS = [
  "FECHA",
  "MOTIVO DE CONSULTA",
  "NOMBRE",
  "TELEFONO",
  "EMAIL",
  "QUÉ PIDE",
  "CAMPAÑA",
  "DETALLE",
  "ENLACE WHATSAPP",
  "ESTADO",
  "ID",
  "SLUG",
  "UTM_SOURCE",
  "UTM_MEDIUM",
  "UTM_CAMPAIGN",
  "UTM_CONTENT",
  "UTM_TERM",
];

/** Estado con el que entra un lead nuevo, el que la clínica ve en su cola. */
export const LAHERA_DENTAL_INITIAL_STATUS = "NUEVO";

/** Prefijo del ID estable del lead (mismo patrón que `tf`). */
export const LAHERA_DENTAL_INGESTA_PREFIX = "ld";
const QUESTIONS_ID = /^ld-q-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

/**
 * Servicio legible de cada landing de la clínica (`QUÉ PIDE`).
 *
 * El slug de esta landing (`impl`) no está en el catálogo de GOI —el suyo es
 * `implantes`—, así que se declara aquí con la misma forma: un slug desconocido
 * se escribe tal cual, igual que `campaignLabel` deja el id crudo de una
 * campaña desconocida.
 */
export const LAHERA_DENTAL_SERVICE_LABELS: Record<string, string> = {
  impl: "Implantes",
};

/** Etiqueta legible del servicio; el slug crudo si no está en el catálogo. */
export function laheraDentalServiceLabel(slug: string | undefined): string {
  const raw = (slug ?? "").trim();
  if (!raw) return "";
  return LAHERA_DENTAL_SERVICE_LABELS[raw.toLowerCase()] ?? raw;
}

/**
 * ID de la hoja, o error explícito. El mensaje nombra lo que falta porque lo va
 * a leer quien tenga que entregar la hoja, no un desarrollador. El parámetro
 * existe para poder probar la negativa sin vaciar la constante de la clínica.
 */
export function laheraDentalSheetId(raw: string = LAHERA_DENTAL_SHEET_ID): string {
  const id = String(raw ?? "").trim();
  if (!id) {
    throw new Error(
      "missing LAHERA_DENTAL_SHEET_ID: falta la hoja de cálculo de Laheradental " +
        "(el ID lo entrega el dueño; sin hoja no hay destino para el lead)",
    );
  }
  return id;
}

/**
 * `DETALLE` en texto legible: los campos extra que envió la landing, nunca JSON.
 *
 * Reusa el formateador de GOI (etiquetas cerradas traducidas, valor desconocido
 * tal cual, separador de las pestañas de la clínica) salvo el motivo: aquí el
 * motivo tiene su propia columna (`MOTIVO DE CONSULTA`), así que no se repite.
 */
export function laheraLeadDetail(row: LeadRow): string {
  return goiLeadDetail({ ...row, consulta: undefined });
}

/**
 * Valores de la fila indexados por NOMBRE de columna (nunca por posición).
 *
 * `FECHA` es el instante de entrada en hora de Madrid con la forma
 * `dd/mm/yyyy hh:mm` (el formateador de las colas de campaña). `TELEFONO` viaja
 * con el apóstrofo de texto de `USER_ENTERED` para que la hoja no lo lea como
 * fórmula, y `ENLACE WHATSAPP` es una fórmula que la hoja evalúa. `CAMPAÑA`
 * lleva el nombre legible de `campaignLabel` mientras `UTM_CAMPAIGN` conserva el
 * id crudo. Las columnas de la clínica no aparecen aquí: se quedan vacías.
 */
export function laheraDentalCells(
  row: LeadRow,
  fechaISO = new Date().toISOString(),
): Record<string, string> {
  const utms = row.utms ?? {};
  const campaign = resolveGoiCampaign(row);
  return {
    // La hora con dos dígitos: en una hoja que lee la clínica, «1:49» parece
    // una errata al lado de «13:49».
    FECHA: formatKpCampaignDate(fechaISO).replace(/ (\d):/, " 0$1:"),
    // La landing de `/impl` no pregunta motivo: la celda queda vacía en vez de
    // con un dato inventado.
    "MOTIVO DE CONSULTA": row.consulta ?? "",
    NOMBRE: row.nombre ?? "",
    TELEFONO: goiPhoneCell(row.telefono),
    EMAIL: row.email ?? "",
    "QUÉ PIDE": laheraDentalServiceLabel(row.slug),
    CAMPAÑA: campaignLabel(campaign),
    DETALLE: laheraLeadDetail(row),
    // La celda muestra la frase y lleva la URL detrás: la clínica lee «Enlace
    // WhatsApp», no un enlace crudo de treinta caracteres.
    "ENLACE WHATSAPP": goiWhatsappCell(row.telefono),
    ESTADO: LAHERA_DENTAL_INITIAL_STATUS,
    // Mismo generador que la consolidada de la casa: `ld-` + 16 hex.
    ID: ingestaId(LAHERA_DENTAL_INGESTA_PREFIX, row, fechaISO),
    SLUG: row.slug ?? "",
    UTM_SOURCE: utms["utm_source"] ?? "",
    UTM_MEDIUM: utms["utm_medium"] ?? "",
    UTM_CAMPAIGN: campaign,
    UTM_CONTENT: utms["utm_content"] ?? "",
    UTM_TERM: utms["utm_term"] ?? "",
  };
}

/** Índice de la fila 1 viva: nombre normalizado → primera columna (izquierda). */
function laheraColumnIndex(live: string[]): Map<string, number> {
  const index = new Map<string, number>();
  live.forEach((name, i) => {
    const key = columnNameKey(name);
    // Manda la primera aparición del nombre: un bloque de cabecera duplicado a la
    // derecha no puede escribir la fila dos veces.
    if (key.length > 0 && !index.has(key)) index.set(key, i);
  });
  return index;
}

/** Columnas que la app aporta y que la fila 1 viva no declara. */
function missingLaheraColumns(live: string[]): string[] {
  const index = laheraColumnIndex(live);
  return LAHERA_DENTAL_OWNED_COLUMNS.filter((name) => !index.has(columnNameKey(name)));
}

/** Fila del ancho vivo, con cada valor bajo el nombre de su columna. */
function alignLaheraRow(live: string[], cells: Record<string, string>): string[] {
  const index = laheraColumnIndex(live);
  const outRow = live.map(() => "");
  for (const [name, value] of Object.entries(cells)) {
    const column = index.get(columnNameKey(name));
    if (column !== undefined) outRow[column] = value;
  }
  return outRow;
}

// Fetch seam for tests: inject a mock so unit tests never hit real network.
export type GoFetch = FetchLike;
export function setLaheraDentalFetch(fn: FetchLike | undefined): void {
  setSheetsFetch(fn);
}
export function resetLaheraDentalFetch(): void {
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

/**
 * Escritura de un lead con un ID de hoja explícito. Exportada para poder probar
 * la forma exacta de la fila sin depender de la constante de la clínica: la
 * negativa por ID vacío se queda donde tiene que estar, en `persistLead`.
 *
 * Dos peticiones a Sheets: la lectura de la fila 1 viva y el append acotado al
 * ancho vivo. Si la fila 1 no declara todo el vocabulario de la app se corta con
 * `sheets_header_mismatch` antes de escribir nada.
 */
export async function persistLaheraDentalLead(
  row: LeadRow,
  env: Env,
  sheetId: string,
): Promise<void | PersistResult> {
  const id = laheraDentalSheetId(sheetId);
  const isContactStep = row.slug === "impl" && row.step === 1;
  const isQuestionsStep = row.slug === "impl" && row.step === 2 && Boolean(row.lead_id);
  const leadId = isContactStep ? `ld-q-${crypto.randomUUID()}` : row.lead_id;
  if (isQuestionsStep && !QUESTIONS_ID.test(leadId ?? "")) throw new Error("lead_not_found");
  // Explicit local/dev stub: SHEETS_MOCK=1 never touches Google.
  // Production Pages projects MUST NOT set this variable.
  if (env.SHEETS_MOCK === "1") return isContactStep ? { id: leadId, mocked: true } : undefined;
  const sa = serviceAccountFrom(env);
  const fetchFn = resolveSheetsFetch();
  const jwt = await createServiceAccountJwt(sa.clientEmail, sa.privateKey);
  const accessToken = await requestAccessToken(fetchFn, jwt);
  const fechaISO = new Date().toISOString();
  const tab = SHEET_TAB_LAHERA_DENTAL;
  const live = await getTabHeaderRow({ fetchFn, accessToken, sheetId: id, tab });
  const missing = missingLaheraColumns(live);
  if (missing.length > 0) {
    throw new Error(`sheets_header_mismatch:${tab} missing (${missing.join(", ")})`);
  }
  if (isQuestionsStep && leadId) {
    const columns = laheraColumnIndex(live);
    const idColumn = toColLetters(columns.get("ID")! + 1);
    const detailColumn = toColLetters(columns.get("DETALLE")! + 1);
    const sheetRow = await findRowIndexById({ fetchFn, accessToken, sheetId: id, tab, idColumn, leadId });
    if (sheetRow === null) throw new Error("lead_not_found");
    await updateRangeValues({
      fetchFn,
      accessToken,
      sheetId: id,
      range: `${a1Tab(tab)}!${detailColumn}${sheetRow}`,
      values: [[laheraLeadDetail(row)]],
      valueInputOption: "RAW",
    });
    return { id: leadId };
  }
  const cells = laheraDentalCells(row, fechaISO);
  if (isContactStep && leadId) cells.ID = leadId;
  const outRow = alignLaheraRow(live, cells);
  // Rango acotado al ancho vivo: con el tab entero Sheets detectaba la tabla
  // sobre toda la hoja y podía arrancar la fila fuera de la columna A.
  await appendValuesRow({
    fetchFn,
    accessToken,
    sheetId: id,
    tab,
    row: outRow,
    range: `${a1Tab(tab)}!A:${toColLetters(live.length)}`,
  });
  return isContactStep ? { id: leadId } : undefined;
}

export const laheraDentalAdapter: LeadAdapter = {
  async persistLead(row: LeadRow, env: Env): Promise<void | PersistResult> {
    // Sin hoja configurada no hay destino: se lanza antes de tocar nada para que
    // el lead no se pierda en silencio.
    const sheetId = laheraDentalSheetId();
    return persistLaheraDentalLead(row, env, sheetId);
  },
};
