/**
 * Adaptador de leads de Doctor Tourón (Vilagarcía de Arousa).
 *
 * La hoja de la clínica tiene UNA sola pestaña de trabajo, `LEADS`, y su fila 1
 * está medida en vivo (2026-12-08): 30 columnas con el BLOQUE TÉCNICO primero
 * (`ID`, `SLUG`, `UTM_*`) y después la identidad y la cola de la clínica. Cada
 * alta escribe UNA fila con lo que la app sabe del lead:
 *
 *  - identidad y contacto (`FECHA`, `NOMBRE`, `TELEFONO`, `EMAIL`), el servicio
 *    legible (`ORIGEN`), la campaña (`CAMPAÑA`) y el detalle de lo que no tiene
 *    columna propia (`DETALLE`);
 *  - la atribución (`ID`, `SLUG` y los cinco `UTM_*`).
 *
 * El resto de columnas (envío de WhatsApp, motivo de consulta, intentos, cita,
 * recordatorios, resultados, forma de pago, importes, observaciones) son de la
 * clínica: la app las deja vacías y nunca las lee.
 *
 * `LEADS_IMPLANTES` queda CONGELADA como histórico: no se le escribe ni se le
 * lee. Ese es el cambio que fija `tests/doctor-touron-jornada.test.ts`, que
 * falla si el adaptador vuelve a apuntar allí.
 *
 * Regla de la casa: NADA por posición. Se lee la fila 1 viva (una sola lectura,
 * una fila) y cada valor se coloca bajo su NOMBRE, así que el orden real de la
 * pestaña —que no es el de la tabla del estándar— no puede desparramar la fila.
 * Si la fila 1 no declara una columna que la app aporta, se escribe el resto y
 * queda el aviso con la lista: perder un dato es malo, perder el paciente es
 * peor. El único caso que sí corta es una fila 1 vacía, donde no hay ninguna
 * columna bajo la cual alinear.
 *
 * `DETALLE` es el sitio del estándar para lo que no tiene columna propia: aquí
 * aterriza el horario de llamada, que antes vivía en `HORARIO PARA LLAMAR /
 * MOTIVO DE CONSULTA` (columna de la clínica, y la app no escribe ahí). La
 * escritura va por el único camino que deja la celda Y su nota:
 * `escribirFilaAnclada`.
 */
import { campaignLabel } from "../_lib/campanas";
import { hojaDeClinica } from "../_lib/hojas";
import { formatKpCampaignDate } from "./kp-dental";
import type { Env, LeadAdapter, LeadRow, PersistResult } from "./base";
import { goiLeadDetail, goiPhoneTextCell, goiOrigenDeLanding } from "./goi";
import {
  columnNameKey,
  createServiceAccountJwt,
  escribirFilaAnclada,
  readTabGrid,
  requestAccessToken,
  resolveSheetsFetch,
  resetSheetsFetch,
  setSheetsFetch,
  type FetchLike,
} from "./sheets";

/** Max length for the CAMPAÑA column (utm_campaign, sanitized). */
export const DOCTOR_TOURON_CAMPAIGN_MAX_LENGTH = 120;

/**
 * Resolves the CAMPAÑA cell from a lead row. Pure: never throws, never
 * blocks the lead — absent/invalid utm_campaign resolves to "". En esta clínica,
 * sin UTM se usa el slug: una jornada se identifica por su landing para no
 * mezclar orígenes.
 */
export function resolveDoctorTouronCampaign(row: LeadRow): string {
  const raw = row.utms?.["utm_campaign"];
  if (typeof raw === "string" && raw.trim()) {
    return raw.trim().slice(0, DOCTOR_TOURON_CAMPAIGN_MAX_LENGTH);
  }
  // Sin UTM (tráfico directo o QR): el slug identifica la landing
  // (p. ej. jornada-impl-octubre) para no mezclar orígenes.
  const slug = typeof row.slug === "string" ? row.slug.trim() : "";
  return slug.slice(0, DOCTOR_TOURON_CAMPAIGN_MAX_LENGTH);
}

export const DOCTOR_TOURON_SHEET_ID_DEFAULT = "1IRZj-LwTvS5AFjEdJKo92d1biE69gysuatbtMjmrutE";

/** La ÚNICA pestaña de leads que recibe filas. */
export const SHEET_TAB_DOCTOR_TOURON = "LEADS";

/**
 * Pestaña de campaña de la clínica, CONGELADA como histórico (`LEADS_IMPLANTES`
 * y sus 268 filas). No se le escribe, no se le lee y no se borra; existe como
 * constante para que la prueba del destino pueda demostrar que ninguna petición
 * la toca.
 */
export const DOCTOR_TOURON_FROZEN_TAB = "LEADS_IMPLANTES";

/**
 * Última columna que se lee: `AH`, un margen sobre el ancho vivo conocido
 * (`AD`). El orden de la fila 1 es libre —el dueño puso el bloque técnico
 * delante—, así que la lectura no depende de qué nombre haya en cada letra.
 */
const DOCTOR_TOURON_GRID_LAST_COLUMN = "AH";

/**
 * Fila 1 EXACTA de `LEADS` (medida en vivo el 2026-12-08: 30 columnas, A..AD).
 *
 * Texto y orden literales del Sheet: no se renombra ni se reordena ninguna
 * columna viva. La escritura NO usa estas posiciones —todo se resuelve por
 * NOMBRE contra la fila 1 viva—; se declara para documentar la pestaña y para
 * que las pruebas la fijen contra la hoja medida. Faltan, respecto de las 34
 * columnas del estándar, cuatro columnas de la CLÍNICA (`FACTURACIÓN (€)`,
 * `ESTADO`, `ANOTACIONES` y la vacía reservada): la app no las escribe ni las
 * espera.
 */
export const DOCTOR_TOURON_SHEET_HEADER = [
  "ID",
  "SLUG",
  "UTM_SOURCE",
  "UTM_MEDIUM",
  "UTM_CAMPAIGN",
  "UTM_CONTENT",
  "UTM_TERM",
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
];

/**
 * Columnas que la app aporta, por NOMBRE. Las demás son de la clínica y la fila
 * nueva las deja vacías.
 *
 * Es la lista que se busca en la fila 1 viva: si falta una, se escribe el resto
 * y se avisa. Renombrar una columna de la clínica no rompe el alta.
 */
export const DOCTOR_TOURON_LEADS_OWNED_COLUMNS = [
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
 * Marcador estable de columnas ausentes: la fila 1 viva manda y lo que no
 * declara no se escribe, pero el alta sigue y queda la lista en el log. Nunca
 * se aborta un lead por una columna renombrada.
 */
export const DOCTOR_TOURON_LEADS_COLUMN_WARN_KEY = "doctor_touron_leads_columnas_faltantes";

/**
 * Valores de la fila nueva de `LEADS`, indexados por NOMBRE de columna (nunca
 * por posición).
 *
 * `FECHA` viaja con el instante ISO de entrada, igual que antes de la
 * migración: la hoja la guarda como fecha real (el rango se escribe en
 * `USER_ENTERED`) y así el dato no cambia de forma. `TELEFONO` va como texto
 * para no perder el `+` ni los ceros. `CAMPAÑA` es el nombre legible de la
 * campaña que resuelve `resolveDoctorTouronCampaign` —con el slug como respaldo
 * cuando no hay UTM—, mientras `UTM_CAMPAIGN` conserva el id crudo. `DETALLE`
 * reúne lo que no tiene columna propia (el horario, entre otras respuestas).
 * Las columnas de la clínica no aparecen aquí: no escribirlas es lo que las
 * deja intactas.
 */
export function doctorTouronCells(
  row: LeadRow,
  fechaISO = new Date().toISOString(),
): Record<string, string> {
  const utms = row.utms ?? {};
  return {
    ID: (row.lead_id ?? "").trim(),
    SLUG: row.slug ?? "",
    UTM_SOURCE: utms["utm_source"] ?? "",
    UTM_MEDIUM: utms["utm_medium"] ?? "",
    UTM_CAMPAIGN: utms["utm_campaign"] ?? "",
    UTM_CONTENT: utms["utm_content"] ?? "",
    UTM_TERM: utms["utm_term"] ?? "",
    // `FECHA` va como fecha legible («dd/mm/yyyy HH:mm», hora de Madrid), no como
    // ISO: la escritura es USER_ENTERED y con locale es_ES un ISO 8601 NO se
    // interpreta como fecha, se queda como texto (visto en Touron el 09-12).
    FECHA: formatKpCampaignDate(fechaISO).replace(/ (\d):/, " 0$1:"),
    NOMBRE: row.nombre ?? "",
    TELEFONO: goiPhoneTextCell(row.telefono),
    EMAIL: row.email ?? "",
    // Un slug fuera del catálogo se escribe tal cual (nunca un servicio
    // inventado): el ORIGEN siempre dice algo verdadero.
    ORIGEN: goiOrigenDeLanding(row.slug).origen,
    CAMPAÑA: campaignLabel(resolveDoctorTouronCampaign(row)),
    DETALLE: goiLeadDetail(row),
  };
}

/** Índice de la fila 1 viva: nombre normalizado → primera columna (izquierda). */
function doctorTouronColumnIndex(live: string[]): Map<string, number> {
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
function alignDoctorTouronRow(live: string[], cells: Record<string, string>): string[] {
  const index = doctorTouronColumnIndex(live);
  const outRow = live.map(() => "");
  for (const [name, value] of Object.entries(cells)) {
    const column = index.get(columnNameKey(name));
    if (column !== undefined) outRow[column] = value;
  }
  return outRow;
}

// Fetch seam for tests: inject a mock so unit tests never hit real network.
export type GoFetch = FetchLike;
export function setDoctorTouronFetch(fn: FetchLike | undefined): void {
  setSheetsFetch(fn);
}
export function resetDoctorTouronFetch(): void {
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

export const doctorTouronAdapter: LeadAdapter = {
  async persistLead(row: LeadRow, env: Env): Promise<void | PersistResult> {
    // Explicit local/dev stub: SHEETS_MOCK=1 never touches Google.
    // Production Pages projects MUST NOT set this variable.
    if (env.SHEETS_MOCK === "1") return undefined;
    // La hoja sale de la MISMA puerta que el resto (`hojaDeClinica`). El `??`
    // solo satisface al tipo: esta clínica está en `hojasPorDefecto`, así que
    // sin variable ya devuelve su constante (y la no-deriva la vigila
    // `tests/hojas-resolucion.test.ts`).
    const sheetId = hojaDeClinica("doctor-touron", env) ?? DOCTOR_TOURON_SHEET_ID_DEFAULT;
    const sa = serviceAccountFrom(env);
    const tab = SHEET_TAB_DOCTOR_TOURON;
    const fetchFn = resolveSheetsFetch();
    const jwt = await createServiceAccountJwt(sa.clientEmail, sa.privateKey);
    const accessToken = await requestAccessToken(fetchFn, jwt);
    const fechaISO = new Date().toISOString();
    // ID estable de la fila (igual patrón que el resto de las clínicas).
    row.lead_id = crypto.randomUUID();

    // UNA lectura: la fila 1 viva y las filas de datos, para calcular dónde va
    // el alta y alinear cada valor bajo su columna.
    const { header: live, rows } = await readTabGrid({
      fetchFn,
      accessToken,
      sheetId,
      tab,
      lastColumn: DOCTOR_TOURON_GRID_LAST_COLUMN,
    });
    // Sin ninguna columna no hay dónde alinear: seguir escribiría el lead a
    // ciegas por columnas ajenas. Es el único caso que corta el alta.
    if (live.every((name) => name.trim() === "")) {
      throw new Error(`sheets_header_mismatch:${tab} empty header`);
    }
    const index = doctorTouronColumnIndex(live);
    const missing = DOCTOR_TOURON_LEADS_OWNED_COLUMNS.filter(
      (name) => !index.has(columnNameKey(name)),
    );
    if (missing.length > 0) {
      // Regla de la casa: perder atribución es malo, perder el paciente es peor.
      console.warn(DOCTOR_TOURON_LEADS_COLUMN_WARN_KEY, missing);
    }

    // UNA escritura, anclada en la primera fila libre bajo el último `NOMBRE`:
    // las filas de totales de la clínica no empujan el alta al fondo. El helper
    // escribe también la nota de `DETALLE`.
    await escribirFilaAnclada({
      fetchFn,
      accessToken,
      sheetId,
      tab,
      header: live,
      rows,
      valores: alignDoctorTouronRow(live, doctorTouronCells(row, fechaISO)),
      warningKey: "doctor_touron_leads_append_respaldo",
    });
    // El ID escrito viaja en la respuesta (`lead_id`): es el mismo valor de la
    // columna `ID`, así que el smoke encuentra la fila por su `ID` y no por el
    // teléfono. Misma fila, mismo id: no se inventa ninguno.
    return { id: row.lead_id };
  },
};
