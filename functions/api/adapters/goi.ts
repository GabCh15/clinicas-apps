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

function sheetIdFor(clinic: string, env: Env): string | undefined {
  return env[`SHEET_ID_${clinic.toUpperCase()}`];
}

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
 * ID de la fila GOI (columna ID = AA).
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
 * Cabecera EXACTA de LEADS_IMPLANTES (fila 1 viva medida 2026-10-15,
 * columnas A..AC, 29 columnas) + `UTM_CAMPAIGN` declarada al final (AD).
 *
 * Texto y orden literales del Sheet: NO renombrar ni reordenar columnas vivas
 * y NO eliminar el 4º `INTENTO DE CONTACTO #4`. `ensureHeaderAndAppend` alinea
 * por NOMBRE contra la fila 1 real, así que declarar el vocabulario completo
 * hace que ID (AA), UTM_SOURCE (AB), UTM_MEDIUM (AC) y UTM_CAMPAIGN (AD) caigan
 * en su columna sin resolver posiciones por el valor.
 *
 * Nota: `NOMBRE Y EDAD DEL NIÑO` NO está en el header vivo de IMPLANTES (solo
 * en LEADS NIÑOS); las filas históricas que la traen quedan con `""` al no
 * existir el nombre en el vocabulario declarado.
 */
export const GOI_SHEET_HEADER = [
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

export const GOI_SHEET_ID_DEFAULT = "13UH-myAJHopT89n3OiAMpcLqub9jFEOmvrCvoqciB5Q";

export const GOI_SHEET_TAB_DEFAULT = "LEADS_IMPLANTES";

/**
 * Row values en orden GOI_SHEET_HEADER (30 celdas A..AD).
 *
 * Solo rellenamos las columnas que la app posee: contacto/horario, `ID` y la
 * atribución (`UTM_SOURCE`/`UTM_MEDIUM`/`UTM_CAMPAIGN`). El resto (intentos,
 * recordatorios, ACUDIÓ/COMPRÓ, OBSERVACIONES, PRESUPUESTO/ACEPTADO/
 * FACTURACIÓN, ESTADO y notas) son de la clínica y van en `""` para que
 * `ensureHeaderAndAppend` las deje vacías. La campaña nunca bloquea: `""` si
 * falta. El ID nunca queda vacío: ver `resolveGoiLeadId`.
 */
export function leadRowToAppendValues(row: LeadRow, fechaISO = new Date().toISOString()): string[] {
  // /peques sustituye el selector de horario por "nombre y edad del peque".
  // La hoja viva de GOI comparte la columna B para horario/motivo, así que
  // guardamos ahí el dato infantil sin alterar la cabecera ni las columnas
  // operativas propiedad de la clínica.
  const horarioOMotivo = row.slug === "peques" ? row.hijo ?? "" : row.horario ?? "";
  return [
    fechaISO,
    horarioOMotivo,
    row.nombre,
    row.telefono,
    row.email ?? "",
    "", // INTENTO DE CONTACTO #1
    "", // INTENTO DE CONTACTO #2
    "", // INTENTO DE CONTACTO #3
    "", // INTENTO DE CONTACTO #4
    "", // ENLACE WHATSAPP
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
    resolveGoiLeadId(row), // ID (AA)
    row.utms?.["utm_source"] ?? "", // UTM_SOURCE (AB)
    row.utms?.["utm_medium"] ?? "", // UTM_MEDIUM (AC)
    resolveGoiCampaign(row), // UTM_CAMPAIGN (AD)
  ];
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
  async persistLead(row: LeadRow, env: Env): Promise<void> {
    // Explicit local/dev stub: SHEETS_MOCK=1 never touches Google.
    // Production Pages projects MUST NOT set this variable.
    if (env.SHEETS_MOCK === "1") return undefined;
    const sheetId = sheetIdFor(row.clinic, env) ?? GOI_SHEET_ID_DEFAULT;
    const sa = serviceAccountFrom(env);
    const tab = env.SHEET_TAB_GOI || GOI_SHEET_TAB_DEFAULT;
    const fetchFn = resolveSheetsFetch();
    const jwt = await createServiceAccountJwt(sa.clientEmail, sa.privateKey);
    const accessToken = await requestAccessToken(fetchFn, jwt);
    await ensureHeaderAndAppend({
      fetchFn,
      accessToken,
      sheetId,
      tab,
      header: [...GOI_SHEET_HEADER],
      row: leadRowToAppendValues(row),
    });
    return undefined;
  },
};
