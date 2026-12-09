import { appendIngesta } from "../_lib/ingestaCanonica";
import { hojaDeClinica } from "../_lib/hojas";
import type { Env, LeadAdapter, LeadRow } from "./base";
import {
  a1Tab,
  createServiceAccountJwt,
  ensureHeaderAndAppend,
  readTabGrid,
  requestAccessToken,
  resolveSheetsFetch,
  resetSheetsFetch,
  setSheetsFetch,
  updateRangeValues,
  type FetchLike,
} from "./sheets";

/** Max length for the CAMPAÑA column (utm_campaign, sanitized). */
export const FADES_CAMPAIGN_MAX_LENGTH = 120;

/**
 * Resolves the CAMPAÑA cell from a lead row. Pure: never throws, never
 * blocks the lead — absent/invalid utm_campaign resolves to "".
 */
export function resolveFadesCampaign(row: LeadRow): string {
  const raw = row.utms?.["utm_campaign"];
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return trimmed.slice(0, FADES_CAMPAIGN_MAX_LENGTH);
}

/**
 * Exact column order of the LEADS_IMPLANTES sheet tab (user-owned header),
 * measured live: 26 columns A..Z. Only FECHA ENTRADA, HORARIO PARA LLAMAR /
 * MOTIVO DE CONSULTA, NOMBRE, MÓVIL, EMAIL and CAMPAÑA are app-owned; the rest
 * (call attempts, appointment, status, budget, notes, FECHA) belong to the
 * clinic and are always written as "". W (index 22) is an empty live header
 * cell and is declared as "" for the same reason.
 */
export const FADES_SHEET_HEADER = [
  "FECHA ENTRADA",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
  "INTENTO CONTACTO #1",
  "INTENTO CONTACTO #2",
  "INTENTO CONTACTO #3",
  "WHATSAPP",
  "¿QUIEN HA LLAMADO?",
  "FECHA CITA",
  "¿ AGENDADO ?",
  "¿ ACUDIÓ ?",
  "¿ COMPRÓ ?",
  "¿ COMPRÓ MÁS ?",
  "OBSERVACIONES",
  "PRESUPUESTO (€)",
  "ACEPTADO (€)",
  "FACTURACIÓN (€)",
  "ESTADO",
  "OBSERVACIONES POST PRESUPUESTO",
  "ACTUALIZACIÓN SEMANAL",
  "",
  "MOTIVO DE ACTUALIZACIÓN - ESTADO DEL CLIENTE",
  "FECHA",
  "CAMPAÑA",
];

export const FADES_SHEET_ID_DEFAULT = "1Esnd6HXGhjEfDfidVPio8-Or2Oe-wi62cvldmKyJThk";

/**
 * Marcador estable de columnas ausentes en la pestaña de la clínica.
 *
 * La fila 1 del cliente manda: un nombre que no está no se escribe y el alta
 * sigue (perder la atribución de una columna es malo, perder el paciente es
 * peor). El aviso deja la lista de lo que falta.
 */
export const FADES_LEADS_COLUMN_WARN_KEY = "fades_leads_columnas_faltantes";

export const SHEET_TAB_FADES = "LEADS_IMPLANTES";

/** Column indexes of the app-owned cells inside FADES_SHEET_HEADER. */
const FECHA_ENTRADA_IDX = 0;
const HORARIO_IDX = 1;
const NOMBRE_IDX = 2;
const MOVIL_IDX = 3;
const EMAIL_IDX = 4;
const CAMPANA_IDX = 25;

function fnv1a64Hex(input: string): string {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  for (const byte of new TextEncoder().encode(input)) {
    hash ^= BigInt(byte);
    hash = BigInt.asUintN(64, hash * prime);
  }
  return hash.toString(16).padStart(16, "0");
}

/** ID opaco y estable que enlaza los dos envíos del formulario de Carmona. */
export function resolveFadesLeadId(row: LeadRow): string {
  const explicit = (row.lead_id ?? "").trim();
  if (explicit) return explicit;
  const canonical = ["fades-carmona-v1", row.telefono, row.nombre, row.slug ?? ""].join("\u0000");
  return `fades-${fnv1a64Hex(canonical)}`;
}

export function resolveFadesStepTwoDetail(row: LeadRow): string {
  const labels: Record<string, string> = { manana: "Mañana", mediodia: "Mediodía", tarde: "Tarde" };
  const horario = row.horario ? (labels[row.horario] ?? row.horario) : "";
  return [horario, row.situacion?.trim() ?? ""].filter(Boolean).join(" · ");
}

/**
 * Row values in FADES_SHEET_HEADER order (26 cells, positional). The ISO
 * timestamp goes to FECHA ENTRADA (A), never to FECHA (Y): that column is a
 * human-owned tracking field. Campaign never blocks: "" when absent.
 */
export function leadRowToAppendValues(row: LeadRow, fechaISO = new Date().toISOString()): string[] {
  const values = FADES_SHEET_HEADER.map(() => "");
  values[FECHA_ENTRADA_IDX] = fechaISO;
  values[HORARIO_IDX] = row.horario ?? "";
  values[NOMBRE_IDX] = row.nombre;
  values[MOVIL_IDX] = row.telefono;
  values[EMAIL_IDX] = row.email ?? "";
  values[CAMPANA_IDX] = resolveFadesCampaign(row);
  return values;
}

// Fetch seam for tests: inject a mock so unit tests never hit real network.
export type GoFetch = FetchLike;
export function setFadesFetch(fn: FetchLike | undefined): void {
  setSheetsFetch(fn);
}
export function resetFadesFetch(): void {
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

export const fadesAdapter: LeadAdapter = {
  async persistLead(row: LeadRow, env: Env) {
    const isCarmonaTwoStep = row.slug === "carmona";
    const step = row.step ?? 1;
    const leadId = resolveFadesLeadId(row);
    // Explicit local/dev stub: SHEETS_MOCK=1 never touches Google.
    // Production Pages projects MUST NOT set this variable.
    if (env.SHEETS_MOCK === "1") {
      return isCarmonaTwoStep && step === 1 ? { id: leadId, mocked: true } : undefined;
    }
    // La hoja sale de la MISMA puerta que el resto (`hojaDeClinica`). El `??`
    // solo satisface al tipo: esta clínica está en `hojasPorDefecto`, así que
    // sin variable ya devuelve su constante (y la no-deriva la vigila
    // `tests/hojas-resolucion.test.ts`).
    const sheetId = hojaDeClinica("fades", env) ?? FADES_SHEET_ID_DEFAULT;
    const sa = serviceAccountFrom(env);
    const tab = SHEET_TAB_FADES;
    const fetchFn = resolveSheetsFetch();
    const jwt = await createServiceAccountJwt(sa.clientEmail, sa.privateKey);
    const accessToken = await requestAccessToken(fetchFn, jwt);
    if (isCarmonaTwoStep && step === 2) {
      const grid = await readTabGrid({ fetchFn, accessToken, sheetId, tab, lastColumn: "Z" });
      const wantedPhone = row.telefono.replace(/\D/g, "");
      let sheetRow: number | null = null;
      for (let index = grid.rows.length - 1; index >= 0; index--) {
        const currentPhone = String(grid.rows[index]?.[MOVIL_IDX] ?? "").replace(/\D/g, "");
        if (currentPhone && currentPhone === wantedPhone) {
          sheetRow = index + 2;
          break;
        }
      }
      if (!sheetRow) throw new Error("lead_not_found");
      await updateRangeValues({
        fetchFn,
        accessToken,
        sheetId,
        range: `${a1Tab(tab)}!B${sheetRow}:B${sheetRow}`,
        values: [[resolveFadesStepTwoDetail(row)]],
      });
      if (row.email) {
        await updateRangeValues({
          fetchFn,
          accessToken,
          sheetId,
          range: `${a1Tab(tab)}!E${sheetRow}:E${sheetRow}`,
          values: [[row.email]],
        });
      }
      return undefined;
    }
    // MISMA fecha en la cola y en la consolidada (un lead = un instante).
    const fechaISO = new Date().toISOString();
    await ensureHeaderAndAppend({
      fetchFn,
      accessToken,
      sheetId,
      tab,
      header: [...FADES_SHEET_HEADER],
      row: leadRowToAppendValues(row, fechaISO),
      // The 26 declared names ARE the live row 1 of LEADS_IMPLANTES. Aligning
      // by name would drift a value to whatever far-right column carries a
      // similar name (the incident wrote the date into Y/AW), and the default
      // "extend-header" policy rewrites row 1 with a PUT whenever a declared
      // name is not found byte-exact, which is how the row kept growing to the
      // right. "declared-position" places each value at its declared index and
      // never rewrites row 1.
      missingColumnPolicy: "declared-position",
      // values.append resolves the "table" on its own: in this tab it wrote a
      // fresh lead 25 columns to the right of the declared start (measured
      // live: Z=date, AA=horario, AB=nombre, AS=campaña) because the sheet
      // carries stray legacy content far to the right. The deterministic PUT
      // branch writes the whole declared-width row above the first free row and
      // leaves the clinic formatting untouched.
      placeAfterLastContentRow: true,
      // Anchor on C (NOMBRE): every real lead in this tab has a name, while the
      // totals/legacy rows that push the anchor to the bottom of the sheet do
      // not. With the anchor the new lead can never be written above the last
      // row that carries a NOMBRE, and a stray value in a far column of a lower
      // row cannot move it.
      anchorColumn: 3,
      // Columna ausente = aviso, nunca alta perdida.
      missingColumnsLogKey: FADES_LEADS_COLUMN_WARN_KEY,
    });
    // Escritura doble best-effort a la consolidada `LEADS`: la pestaña de la
    // clínica YA está escrita, así que un fallo aquí se registra y NUNCA pierde
    // el lead ni devuelve error al paciente.
    try {
      await appendIngesta({
        fetchFn,
        accessToken,
        sheetId,
        tab: "LEADS",
        row,
        fechaISO,
        prefijo: "fd",
      });
    } catch (err) {
      console.warn("fades_leads_ingesta_error", err);
    }
    return isCarmonaTwoStep ? { id: leadId } : undefined;
  },
};
