import type { Env, LeadAdapter, LeadRow } from "./base";
import { WHATSAPP_LINK_FORMULA } from "./goi";
import { newIngestaHeader } from "../_lib/sheetAdmin";
import { clinicSheet } from "../_lib/sheetContract";
import {
  a1Tab,
  appendValuesRow,
  columnNameKey,
  createServiceAccountJwt,
  ensureHeaderAndAppend,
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

/**
 * Ingesta de KP Dental: una sola cola, la campaña de implantes.
 *
 * La hoja es la de la clínica (S4) y su pestaña `LEADS_IMPLANTES` (gid
 * 815263753) es un clon de la cabecera de 30 columnas de GOI, así que este
 * adaptador reproduce ese contrato: el enlace de WhatsApp en el índice 9 y
 * UTM_SOURCE / UTM_MEDIUM / UTM_CAMPAIGN en 27-29.
 */

/** Variable de entorno con la planilla de la clínica (S8). Sin default: se inyecta en Pages. */
export const KP_DENTAL_SHEET_ID_ENV = "SHEET_ID_KP_DENTAL";

/** Única pestaña que escribe la landing (`/impl`). */
export const KP_DENTAL_TAB = "LEADS_IMPLANTES";

/** Max length for the UTM_CAMPAIGN column (utm_campaign, sanitized). */
export const KP_CAMPAIGN_MAX_LENGTH = 120;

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
 * ID de la fila KP (columna ID = AA), mismo criterio que el de GOI: el repo no
 * tiene un generador genérico de lead-id, así que en vez de dejar la columna
 * vacía se deriva una huella **estable y determinista** de la fila:
 * `kp-` + 16 hex de FNV-1a 64 sobre el NUL-join de (telefono, email, nombre,
 * horario, slug) con la etiqueta de versión `kp-lead-v1`. Mismo contenido ⇒
 * mismo ID (dedup de reintentos); contactos distintos ⇒ IDs distintos. No
 * depende de la fecha ni del aleatorio. El ID es opaco: el hash no expone la
 * PII en claro, pero SÍ es un hash sin sal de datos de contacto (no usar como
 * identificador de seguridad).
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
 * Cabecera EXACTA de `LEADS_IMPLANTES` en la planilla de KP Dental: las 30
 * columnas del contrato de GOI (A..AD), medido en la pestaña que la clínica
 * clonó (L2). Texto y orden literales: NO renombrar ni reordenar, y NO
 * eliminar el 4º `INTENTO DE CONTACTO #4`. `ensureHeaderAndAppend` alinea por
 * NOMBRE contra la fila 1 real, así que declarar el vocabulario completo hace
 * que ENLACE WHATSAPP (J), ID (AA), UTM_SOURCE (AB), UTM_MEDIUM (AC) y
 * UTM_CAMPAIGN (AD) caigan en su columna sin resolver posiciones por el valor.
 */
export const KP_DENTAL_SHEET_HEADER = [
  "FECHA",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  "NOMBRE",
  "TELEFONO",
  "EMAIL",
  "INTENTO DE CONTACTO #1",
  "INTENTO DE CONTACTO #2",
  "INTENTO DE CONTACTO #3",
  "INTENTO DE CONTACTO #4",
  "ENLACE WHATSAPP",
  "ENVIO WHATSAPP",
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
  "MOTIVO DE ACTUALIZACIÓN - ESTADO DEL CLIENTE",
  "ID",
  "UTM_SOURCE",
  "UTM_MEDIUM",
  "UTM_CAMPAIGN",
];

/** Celda del enlace de WhatsApp (columna J). */
export const KP_WHATSAPP_LINK_IDX = 9;
/** Celda del ID de la fila (columna AA). */
export const KP_LEAD_ID_IDX = 26;

/**
 * Valores en orden `KP_DENTAL_SHEET_HEADER` (30 celdas A..AD).
 *
 * Solo se rellenan las columnas que la app posee: contacto/horario, el enlace
 * de WhatsApp (lo escribe la app: el append es USER_ENTERED y una fórmula
 * prefijada a mano se borraría con el lead siguiente), `ID` y la atribución.
 * El resto (intentos, recordatorios, ACUDIÓ/COMPRÓ, OBSERVACIONES,
 * PRESUPUESTO/ACEPTADO/FACTURACIÓN, ESTADO y notas) son de la clínica y van en
 * `""`. La campaña nunca bloquea: `""` si falta. El ID nunca queda vacío: ver
 * `resolveKpLeadId`.
 */
export function leadRowToAppendValues(row: LeadRow, fechaISO = new Date().toISOString()): string[] {
  return [
    fechaISO, // FECHA (A)
    row.horario ?? "", // HORARIO PARA LLAMAR / MOTIVO DE CONSULTA (B)
    row.nombre, // NOMBRE (C)
    row.telefono, // TELEFONO (D)
    row.email ?? "", // EMAIL (E)
    "", // INTENTO DE CONTACTO #1
    "", // INTENTO DE CONTACTO #2
    "", // INTENTO DE CONTACTO #3
    "", // INTENTO DE CONTACTO #4
    WHATSAPP_LINK_FORMULA, // ENLACE WHATSAPP (J, índice 9)
    "", // ENVIO WHATSAPP
    "", // FECHA CITA
    "", // ¿AGENDADO?
    "", // RECORDATORIO DE ASISTENCIA 24H
    "", // RECORDATORIO DE ASISTENCIA 3H
    "", // ¿ACUDIÓ?
    "", // ¿COMPRÓ?
    "", // ¿COMPRÓ MÁS?
    "", // OBSERVACIONES
    "", // PRESUPUESTO (€)
    "", // ACEPTADO (€)
    "", // FACTURACIÓN (€)
    "", // ESTADO
    "", // OBSERVACIONES POST PRESUPUESTO
    "", // ACTUALIZACIÓN SEMANAL
    "", // MOTIVO DE ACTUALIZACIÓN - ESTADO DEL CLIENTE
    resolveKpLeadId(row), // ID (AA, índice 26)
    row.utms?.["utm_source"] ?? "", // UTM_SOURCE (AB, índice 27)
    row.utms?.["utm_medium"] ?? "", // UTM_MEDIUM (AC, índice 28)
    resolveKpCampaign(row), // UTM_CAMPAIGN (AD, índice 29)
  ];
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
 * Forma CRUDA de la fila de ingesta: las columnas conocidas de KP, por NOMBRE.
 *
 * `kpIngestaHeader()` es el vocabulario DECLARADO (base universal + los campos
 * de landing que las colas de KP capturan: hoy, motivo). La cabecera viva de la
 * pestaña puede traer columnas extra (la hoja medida añade
 * `NOMBRE Y EDAD DEL NIÑO`); por eso la fila se alinea por NOMBRE contra la
 * fila 1 viva y ninguna columna se resuelve por posición.
 */
export function kpIngestaCells(
  row: LeadRow,
  fechaISO = new Date().toISOString(),
): Record<string, string> {
  const utms = row.utms ?? {};
  return {
    ID: resolveKpLeadId(row),
    "FECHA ENTRADA": fechaISO,
    NOMBRE: row.nombre,
    "MÓVIL": row.telefono,
    EMAIL: row.email ?? "",
    // Ninguna landing de KP declara categoría: la app no se inventa taxonomía.
    CATEGORIA: "",
    SLUG: row.slug ?? "",
    UTM_SOURCE: utms["utm_source"] ?? "",
    UTM_MEDIUM: utms["utm_medium"] ?? "",
    UTM_CAMPAIGN: resolveKpCampaign(row),
    UTM_CONTENT: utms["utm_content"] ?? "",
    UTM_TERM: utms["utm_term"] ?? "",
    "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA": row.horario ?? "",
    "NOMBRE Y EDAD DEL NIÑO": row.hijo ?? "",
  };
}

interface KpWriteCtx {
  fetchFn: FetchLike;
  accessToken: string;
  sheetId: string;
}

/**
 * Deja la ingesta lista para escribir y devuelve la fila 1 viva con la que
 * alinear la fila nueva:
 * - Pestaña vacía → PUT de la cabecera del contrato (nunca se fuerza encima
 *   de datos existentes).
 * - Pestaña viva → debe llevar todo el vocabulario del contrato; si no,
 *   `sheets_header_mismatch:<TAB>` (la ingesta es de la app: una cabecera
 *   ajena desparramaría la fila, misma guarda que la ingesta de GOI).
 */
async function ensureKpIngestaReady(ctx: KpWriteCtx): Promise<string[]> {
  const tab = kpIngestaTab();
  const contract = kpIngestaHeader();
  const live = await getTabHeaderRow({ ...ctx, tab });
  if (live.length === 0) {
    await updateRangeValues({
      ...ctx,
      range: `${a1Tab(tab)}!A1:${toColLetters(contract.length)}1`,
      values: [[...contract]],
    });
    return [...contract];
  }
  const present = new Set(live.map(columnNameKey));
  const missing = contract.filter((name) => !present.has(columnNameKey(name)));
  if (missing.length > 0) {
    throw new Error(`sheets_header_mismatch:${tab} missing (${missing.join(", ")})`);
  }
  return live;
}

/** Mapea las celdas conocidas bajo el nombre de su columna en la fila 1 viva. */
function alignKpIngestaRow(live: string[], cells: Record<string, string>): string[] {
  const byName = new Map(
    Object.entries(cells).map(([name, value]) => [columnNameKey(name), value]),
  );
  return live.map((col) => byName.get(columnNameKey(col)) ?? "");
}

/**
 * Dual-write a la ingesta `LEADS`.
 *
 * Sin duplicados en reintentos: el ID es determinista (`resolveKpLeadId`), así
 * que si la fila ya está en la columna ID no se vuelve a escribir (misma regla
 * de upsert por ID que el raw de dentalara). El append va acotado a
 * `'TAB'!A:<ancho vivo>` para que Sheets no arranque la escritura fuera de A.
 */
async function appendKpIngesta(ctx: KpWriteCtx, row: LeadRow, fechaISO: string): Promise<void> {
  const tab = kpIngestaTab();
  const live = await ensureKpIngestaReady(ctx);
  const leadId = resolveKpLeadId(row);
  const idIndex = live.findIndex((col) => columnNameKey(col) === "ID");
  if (idIndex >= 0) {
    const existing = await findRowIndexById({
      ...ctx,
      tab,
      leadId,
      idColumn: toColLetters(idIndex + 1),
    });
    if (existing !== null) return;
  }
  const outRow = alignKpIngestaRow(live, kpIngestaCells(row, fechaISO));
  await appendValuesRow({
    ...ctx,
    tab,
    row: outRow,
    range: `${a1Tab(tab)}!A:${toColLetters(live.length)}`,
  });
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
  async persistLead(row: LeadRow, env: Env): Promise<void> {
    // Explicit local/dev stub: SHEETS_MOCK=1 never touches Google.
    // Production Pages projects MUST NOT set this variable.
    if (env.SHEETS_MOCK === "1") return undefined;
    const sheetId = env[KP_DENTAL_SHEET_ID_ENV];
    if (!sheetId) throw new Error(`missing ${KP_DENTAL_SHEET_ID_ENV}`);
    const sa = serviceAccountFrom(env);
    const fetchFn = resolveSheetsFetch();
    const jwt = await createServiceAccountJwt(sa.clientEmail, sa.privateKey);
    const accessToken = await requestAccessToken(fetchFn, jwt);
    // MISMA fecha en la cola y en la ingesta (un lead = un instante).
    const fechaISO = new Date().toISOString();
    await ensureHeaderAndAppend({
      fetchFn,
      accessToken,
      sheetId,
      tab: KP_DENTAL_TAB,
      header: [...KP_DENTAL_SHEET_HEADER],
      row: leadRowToAppendValues(row, fechaISO),
      // Rango explícito `'LEADS_IMPLANTES'!A:AD` (S5): con el nombre del tab a
      // secas, Sheets detecta la "tabla" sobre toda la hoja y puede arrancar la
      // fila fuera de la columna A si hay regiones discontiguas.
      scopeAppendToDeclaredWidth: true,
    });
    // Dual-write best-effort a la ingesta `LEADS`: la cola de campaña es la
    // fuente de verdad y YA está escrita, así que un fallo de la ingesta se
    // registra y NUNCA pierde el lead ni hace fallar la petición.
    try {
      await appendKpIngesta({ fetchFn, accessToken, sheetId }, row, fechaISO);
    } catch (err) {
      console.warn(KP_INGESTA_LOG_KEY, err);
    }
    return undefined;
  },
};
