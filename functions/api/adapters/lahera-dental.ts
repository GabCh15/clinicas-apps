/**
 * Adaptador de leads de Laheradental (Carlet, Valencia) — T6 de
 * odd/tasks/lahera-dental.md (S4).
 *
 * Es el adaptador más simple de la casa, igual que el de trinidad-fonolla:
 *
 *  - pestaña de campaña de la clínica: SÓLO la identidad que el formulario de
 *    `/impl` recoge de verdad (fecha, nombre, móvil, email). El formulario no
 *    pregunta horario ni motivo, así que la cola no declara esa columna: la
 *    cabecera sale del contrato (`requiredQueueHeader()`), no de una copia a
 *    mano, y el dueño añade a la derecha su bloque de trabajo.
 *  - escritura doble a la consolidada `LEADS` (11 columnas canónicas + `CAMPAÑA`
 *    con el nombre legible de `campaignLabel`), best-effort: si falla se
 *    registra y el lead sigue estando en la pestaña de la clínica.
 *
 * El ID de la hoja NO se inventa. La constante está vacía a propósito hasta que
 * el dueño entregue la hoja (T2/T7 pendientes en la tarea), y mientras lo esté
 * el alta se NIEGA aquí en voz alta: devolver ok sin escribir sería justo el
 * fallo silencioso que se quiere evitar. El guardarraíl va antes del stub
 * `SHEETS_MOCK` a propósito: un lead que no se guarda no es un éxito, ni en
 * local.
 */
import { appendIngesta } from "../_lib/ingestaCanonica";
import { requiredQueueHeader } from "../_lib/sheetContract";
import type { Env, LeadAdapter, LeadRow } from "./base";
import {
  createServiceAccountJwt,
  ensureHeaderAndAppend,
  requestAccessToken,
  resolveSheetsFetch,
  resetSheetsFetch,
  setSheetsFetch,
  type FetchLike,
} from "./sheets";

/**
 * Hoja de cálculo de Laheradental.
 *
 * VACÍA A PROPÓSITO: el dueño todavía no ha entregado el ID (ver L3 y T2 de
 * odd/tasks/lahera-dental.md). No se rellena con un valor supuesto ni con el de
 * otra clínica.
 */
export const LAHERA_DENTAL_SHEET_ID = "";

/** Pestaña de campaña de la landing de implantes (`/impl`). */
export const SHEET_TAB_LAHERA_DENTAL = "LEADS_IMPLANTES";

/**
 * Identidad que escribe la app en la pestaña de campaña, del contrato: la
 * landing no recoge motivo ni horario, así que aquí no hay columna que rellenar
 * con un dato que nadie pidió.
 */
export const LAHERA_DENTAL_SHEET_HEADER = requiredQueueHeader();

/** Prefijo del ID estable del lead en la consolidada (mismo patrón que `tf`). */
export const LAHERA_DENTAL_INGESTA_PREFIX = "ld";

/**
 * ID de la hoja, o error explícito. El mensaje nombra lo que falta porque lo va
 * a leer quien tenga que entregar la hoja, no un desarrollador.
 */
export function laheraDentalSheetId(): string {
  const id = LAHERA_DENTAL_SHEET_ID.trim();
  if (!id) {
    throw new Error(
      "missing LAHERA_DENTAL_SHEET_ID: falta la hoja de cálculo de Laheradental " +
        "(el ID lo tiene que entregar el dueño; la constante está vacía a propósito)",
    );
  }
  return id;
}

/** Valores en el orden de LAHERA_DENTAL_SHEET_HEADER. */
export function leadRowToAppendValues(row: LeadRow, fechaISO = new Date().toISOString()): string[] {
  return [fechaISO, row.nombre, row.telefono, row.email ?? ""];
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
 * Escritura doble con un ID de hoja explícito. Exportada para poder probar la
 * forma exacta de las dos filas sin rellenar la constante de la clínica: la
 * negativa por ID vacío se queda donde tiene que estar, en `persistLead`.
 */
export async function persistLaheraDentalLead(
  row: LeadRow,
  env: Env,
  sheetId: string,
): Promise<void> {
  const id = sheetId.trim();
  if (!id) throw new Error("missing lahera-dental sheet id");
  // Explicit local/dev stub: SHEETS_MOCK=1 never touches Google.
  // Production Pages projects MUST NOT set this variable.
  if (env.SHEETS_MOCK === "1") return undefined;
  const sa = serviceAccountFrom(env);
  const fetchFn = resolveSheetsFetch();
  const jwt = await createServiceAccountJwt(sa.clientEmail, sa.privateKey);
  const accessToken = await requestAccessToken(fetchFn, jwt);
  // MISMA fecha en la cola y en la consolidada.
  const fechaISO = new Date().toISOString();
  await ensureHeaderAndAppend({
    fetchFn,
    accessToken,
    sheetId: id,
    tab: SHEET_TAB_LAHERA_DENTAL,
    header: [...LAHERA_DENTAL_SHEET_HEADER],
    row: leadRowToAppendValues(row, fechaISO),
  });
  // Escritura doble best-effort a la consolidada `LEADS`: la pestaña de la
  // clínica YA está escrita, así que un fallo aquí se registra y NUNCA pierde el
  // lead ni devuelve error al paciente.
  try {
    await appendIngesta({
      fetchFn,
      accessToken,
      sheetId: id,
      tab: "LEADS",
      row,
      fechaISO,
      prefijo: LAHERA_DENTAL_INGESTA_PREFIX,
    });
  } catch (err) {
    console.warn("lahera_dental_leads_ingesta_error", err);
  }
  return undefined;
}

export const laheraDentalAdapter: LeadAdapter = {
  async persistLead(row: LeadRow, env: Env): Promise<void> {
    // Sin hoja configurada no hay destino: se lanza antes de tocar nada para que
    // el lead no se pierda en silencio.
    const sheetId = laheraDentalSheetId();
    return persistLaheraDentalLead(row, env, sheetId);
  },
};
