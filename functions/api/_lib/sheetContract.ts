/**
 * Canonical lead-sheet contract, shared by every clinic.
 *
 * Two roles, one common base:
 *
 *  - `ingesta` — ONE tab per clinic (named `LEADS`), append-only, fully app-owned:
 *    identity + record key + attribution. Every lead lands here, always, and
 *    nothing the clinic does can break it. It is the single source for
 *    attribution and reporting, so the metrics pipeline is identical everywhere.
 *
 *  - `cola` — one tab per operational queue (who calls, with which script). The
 *    app writes ONLY the identity prefix (date, motive and kid when the landing
 *    collects them, name, phone, email); from there on the tab belongs to the
 *    clinic (call attempts, status, budget, notes). The clinic may add its own
 *    columns anywhere; the app never writes, reads or reorders them.
 *
 * The base is immutable: names are never removed or renamed, and the code only
 * ever declares base names. `planSheetMigration` turns any live row 1 into the
 * concrete migration work for its role, so the gap is measured, not remembered.
 */

/** Column ownership inside a contract header. */
export type ColumnOwnership = "app" | "clinic";

/** Which contract a header must satisfy. */
export type SheetRole = "ingesta" | "cola";

/** Identity fields the app writes in a queue, besides the always-present core. */
export interface QueueIdentity {
  /** The landing asks for the lead's free text (`HORARIO PARA LLAMAR / MOTIVO DE CONSULTA`). */
  motivo?: boolean;
  /** The landing collects the kid (vuelta al cole, infantil): name and age are identity. */
  nino?: boolean;
}

/** Specific field a landing can capture; each maps to one canonical column name. */
export const SHEET_LANDING_FIELDS = {
  motivo: "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  nino: "NOMBRE Y EDAD DEL NIÑO",
  documento: "DOCUMENTO",
  situacion: "SITUACION",
} as const;

export type LandingField = keyof typeof SHEET_LANDING_FIELDS;

/** Canonical order of the optional landing fields. */
export const SHEET_LANDING_FIELD_ORDER: readonly LandingField[] = ["motivo", "nino", "documento", "situacion"] as const;

/**
 * Universal ingesta base: identity + record key + attribution. This exact block
 * exists in every clinic, so cross-clinic reporting is a plain union. Landing
 * specific data (kid, motive, document, situation) is NOT part of it: an
 * adult-only clinic has no kid column to maintain.
 *
 * Order and columns are the owner's, not ours: `ID` first, and no `CATEGORIA` —
 * that column was invented by this contract and never filled by anyone. His own
 * tabs (Dentalara, Doctor Touron) already had this exact shape.
 *
 * `CAMPAÑA` is APPENDED at the end (column 12) and never inserted: it holds the
 * readable campaign name while `UTM_CAMPAIGN` keeps the raw id, so the first 11
 * positions stay byte-identical for every tab and every reader already using
 * them. The label comes from `_lib/campanas.ts`.
 */
export const SHEET_INGESTA_BASE: readonly string[] = [
  "ID",
  "FECHA ENTRADA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
  "SLUG",
  "UTM_SOURCE",
  "UTM_MEDIUM",
  "UTM_CAMPAIGN",
  "UTM_CONTENT",
  "UTM_TERM",
  "CAMPAÑA",
] as const;

/** Identity columns present in every queue, in canonical order. */
export const SHEET_QUEUE_CORE: readonly string[] = ["FECHA ENTRADA", "NOMBRE", "MÓVIL", "EMAIL"] as const;

/** Optional identity columns, named exactly as in the ingesta header. */
export const SHEET_IDENTITY_MOTIVO = SHEET_LANDING_FIELDS.motivo;
export const SHEET_IDENTITY_NINO = SHEET_LANDING_FIELDS.nino;

/**
 * Ingesta header for a clinic: the universal base plus the specific fields its
 * landings actually capture, in canonical order.
 */
export function requiredIngestaHeader(extraFields: readonly string[] = []): string[] {
  const extras = extraFields.filter((name, index) => extraFields.indexOf(name) === index);
  return [...SHEET_INGESTA_BASE, ...extras];
}

/**
 * Specific fields a clinic's ingesta needs, derived from the landings it runs
 * (its queues): a kid column exists only where a kid queue exists.
 */
export function ingestaExtraFields(queues: readonly { identity?: QueueIdentity }[]): string[] {
  const flags = { motivo: false, nino: false };
  for (const queue of queues) {
    if (queue.identity?.motivo) flags.motivo = true;
    if (queue.identity?.nino) flags.nino = true;
  }
  return SHEET_LANDING_FIELD_ORDER.filter((field) => field === "motivo" || field === "nino")
    .filter((field) => flags[field as "motivo" | "nino"])
    .map((field) => SHEET_LANDING_FIELDS[field]);
}

/**
 * Identity prefix a queue requires from the app, in ingesta order. The clinic's
 * working block (attempts, status, budget…) is NOT part of it: its names are the
 * clinic's business and the app never writes, reads or reorders them.
 */
export function requiredQueueHeader(identity: QueueIdentity = {}): string[] {
  return [
    "FECHA ENTRADA",
    ...(identity.motivo ? [SHEET_IDENTITY_MOTIVO] : []),
    ...(identity.nino ? [SHEET_IDENTITY_NINO] : []),
    "NOMBRE",
    "MÓVIL",
    "EMAIL",
  ];
}

/**
 * Ingesta header with the universal base only.
 * @deprecated the ingesta also carries the clinic's landing fields: use
 * `requiredIngestaHeader(ingestaExtraFields(clinic.queues))` or `planIngestaMigration`.
 */
export const SHEET_INGESTA_HEADER: readonly string[] = requiredIngestaHeader();

/**
 * Recommended working block for a NEW queue tab (canonical names). Legacy queues
 * keep their own names: the clinic owns this block and the app never writes it.
 */
export const SHEET_QUEUE_WORKFLOW: readonly string[] = [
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
] as const;



/**
 * Live label → canonical name, measured against the real sheets (2026-10-18).
 * Keys are never canonical names themselves.
 */
export const SHEET_BASE_ALIASES: Readonly<Record<string, string>> = {
  FECHA: "FECHA ENTRADA",
  "FECHA DE ENTRADA": "FECHA ENTRADA",
  // phone
  TELEFONO: "MÓVIL",
  // free text of the lead
  CONSULTA: "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  // kid block
  "AÑOS": "NOMBRE Y EDAD DEL NIÑO",
  // attempts
  "INTENTO CONTACTO #1": "INTENTO DE CONTACTO #1",
  "INTENTO CONTACTO #2": "INTENTO DE CONTACTO #2",
  "INTENTO CONTACTO #3": "INTENTO DE CONTACTO #3",
  "INTENTO CONTACTO #4": "INTENTO DE CONTACTO #4",
  // whatsapp
  WHATSAPP: "ENLACE WHATSAPP",
  "CONTACTO WHATSAPP": "ENLACE WHATSAPP",
  // appointment / flags: spacing drift
  "FECHA DE CITA": "FECHA CITA",
  "¿ AGENDADO ?": "¿AGENDADO?",
  "¿ ACUDIÓ ?": "¿ACUDIÓ?",
  "¿ COMPRÓ ?": "¿COMPRÓ?",
  "¿ COMPRÓ MÁS ?": "¿COMPRÓ MÁS?",
  "RECORDATORIO DE ASISTENCIA 24 H": "RECORDATORIO DE ASISTENCIA 24H",
  "RECORDATORIO DE ASISTENCIA 3 H": "RECORDATORIO DE ASISTENCIA 3H",
  // `CAMPAÑA` used to be an alias of `UTM_CAMPAIGN` (the per-clinic campaign
  // key). It is a canonical column of its own now —the readable label next to
  // the raw id— so it must NOT be renamed away: an alias key can never also be
  // a canonical name.
};

/** Result of comparing a live row 1 against the header its role requires. */
export interface SheetMigrationPlan {
  role: SheetRole;
  /** Row 1 the tab must satisfy (the required names, in order). */
  required: string[];
  /** True when the required names are all present with canonical spelling. */
  ok: boolean;
  /** Live labels that must be renamed to a canonical name. */
  renames: Array<{ from: string; to: string }>;
  /** Required columns missing from the live sheet; they must be added. */
  additions: string[];
  /** Live columns outside the contract: clinic-specific, kept as they are. */
  extras: string[];
  /**
   * Order drift (informational, not blocking): extras that sit before the last
   * required column. Legacy sheets keep their layout; new ones are born canonical.
   */
  orderDrift: string[];
  /** Target row 1: the required header in order, then the extras. */
  target: string[];
}

/** Live label normalised for matching: strips a UTF-8 BOM and surrounding blanks. */
export function normalizeLabel(liveLabel: unknown): string {
  return String(liveLabel ?? "").replace(/^\ufeff/, "").trim();
}

/** Canonical name for a live label (normalised), or the normalised label itself. */
export function canonicalName(liveLabel: string): string {
  const trimmed = normalizeLabel(liveLabel);
  return SHEET_BASE_ALIASES[trimmed] ?? trimmed;
}

/** Compare a live row 1 with the header a role requires and return the migration work. */
export function planSheetMigration(
  liveHeader: readonly string[],
  required: readonly string[],
  role: SheetRole,
): SheetMigrationPlan {
  const requiredList = [...required];
  const requiredSet = new Set(requiredList);
  const renames: Array<{ from: string; to: string }> = [];
  const extras: string[] = [];
  const extraIndexes: number[] = [];
  const covered = new Set<string>();
  const coveredIndexes: number[] = [];

  liveHeader.forEach((raw, index) => {
    const trimmed = normalizeLabel(raw);
    if (trimmed.length === 0) {
      extras.push("");
      extraIndexes.push(index);
      return;
    }
    const canonical = canonicalName(trimmed);
    if (!requiredSet.has(canonical)) {
      // Outside this role's contract: could still be the other role's column.
      extras.push(canonical);
      extraIndexes.push(index);
      return;
    }
    if (canonical !== trimmed) renames.push({ from: trimmed, to: canonical });
    covered.add(canonical);
    coveredIndexes.push(index);
  });

  const additions = requiredList.filter((name) => !covered.has(name));
  const lastRequiredIndex = coveredIndexes.length > 0 ? Math.max(...coveredIndexes) : -1;
  const orderDrift = extras.filter((_, i) => extraIndexes[i] < lastRequiredIndex);

  return {
    ok: renames.length === 0 && additions.length === 0,
    role,
    required: requiredList,
    renames,
    additions,
    extras,
    orderDrift,
    target: [...requiredList, ...extras],
  };
}

/** Plan a queue tab against the identity prefix its landing requires. */
export function planQueueMigration(liveHeader: readonly string[], identity: QueueIdentity = {}): SheetMigrationPlan {
  return planSheetMigration(liveHeader, requiredQueueHeader(identity), "cola");
}

/**
 * Plan an ingesta tab: the universal base plus the specific fields the clinic's
 * landings capture (derived from its queues).
 */
export function planIngestaMigration(
  liveHeader: readonly string[],
  queues: readonly { identity?: QueueIdentity }[] = [],
): SheetMigrationPlan {
  return planSheetMigration(liveHeader, requiredIngestaHeader(ingestaExtraFields(queues)), "ingesta");
}

/** A queue the clinic works. */
export interface ClinicQueue {
  tab: string;
  /** Identity fields the app writes in this queue (besides the core four). */
  identity: QueueIdentity;
}

/** A clinic under contract. */
export interface ClinicSheet {
  clinic: string;
  sheetId: string;
  /** Ingesta tab (`LEADS`) when the spreadsheet already has one. */
  ingestaTab?: string;
  queues: ClinicQueue[];
  /** Code points at a tab that does not exist in this spreadsheet. */
  brokenTab?: string;
  note?: string;
}

/**
 * Versioned registry of clinic spreadsheets (measured 2026-10-18). Replaces
 * per-environment `SHEET_ID_*` / `SHEET_TAB_*` as the source of truth: the
 * mapping lives in the repository and is auditable.
 */
export const CLINIC_SHEETS: readonly ClinicSheet[] = [
  {
    clinic: "goi",
    sheetId: "13UH-myAJHopT89n3OiAMpcLqub9jFEOmvrCvoqciB5Q",
    ingestaTab: "LEADS",
    queues: [
      { tab: "LEADS_IMPLANTES", identity: { motivo: true } },
      { tab: "LEADS NIÑOS", identity: { motivo: true, nino: true } },
      { tab: "LEADS_VUELTA AL COLE", identity: { motivo: true, nino: true } },
    ],
    note: "la ingesta LEADS está declarada y todavía no existe: por eso hubo que inferir la atribución de 200 leads",
  },
  {
    clinic: "sanchez-arranz",
    sheetId: "1ed8OE99TxnyLEQvlZCS_2f344UvcYBUgJkrS01vVLxU",
    ingestaTab: "LEADS",
    queues: [
      { tab: "LEADS IMPLANTES", identity: { motivo: true } },
      { tab: "LEADS_VUELTA AL COLE", identity: { nino: true } },
      { tab: "LEADS_ESTETICA", identity: { motivo: true } },
    ],
  },
  {
    clinic: "doctor-touron",
    sheetId: "1IRZj-LwTvS5AFjEdJKo92d1biE69gysuatbtMjmrutE",
    ingestaTab: "LEADS",
    queues: [
      { tab: "LEADS_IMPLANTES", identity: { motivo: true } },
      { tab: "LEADS_VUELTA COLE", identity: { nino: true } },
      { tab: "LEADS_BODAS", identity: { motivo: true } },
      { tab: "LEADS_ESTETICA DENTAL", identity: { motivo: true } },
    ],
  },
  {
    clinic: "fades",
    sheetId: "1Esnd6HXGhjEfDfidVPio8-Or2Oe-wi62cvldmKyJThk",
    ingestaTab: "LEADS",
    queues: [
      { tab: "LEADS_IMPLANTES", identity: { motivo: true } },
      { tab: "LEADS_VUELTA AL COLE", identity: { nino: true } },
      { tab: "LEADS SD KIDS", identity: { nino: true } },
      { tab: "LEADS_CLASE GRATIS", identity: { motivo: true } },
    ],
  },
  {
    clinic: "barbara-lizaur",
    sheetId: "1tRX9rQcv_PAuEDti8ulGhbRnqq0JSPW1qVld-7KXqF0",
    ingestaTab: "LEADS",
    queues: [
      { tab: "LEADS_IMPLANTES", identity: { motivo: true } },
      { tab: "Vuelta_Cole", identity: { nino: true } },
    ],
    // La consolidada `LEADS` no existía en esta hoja (leerla devolvía 400): el
    // adaptador la crea con la cabecera canónica en la primera alta. La cola de
    // implantes es del dueño desde `CONTACTO WHATSAPP` y la app no le añade
    // columnas; la atribución (UTM_CAMPAIGN incluida) vive en `LEADS`.
    note: "LEADS se crea por código en la primera alta (dual-write best-effort); la pestaña de implantes es del dueño y no se le añaden columnas",
  },
  {
    clinic: "trinidad-fonolla",
    sheetId: "1gT3nlqZLoDv6EAYUodox14E0g5_2K_yjNIStCtXfc5Y",
    ingestaTab: "LEADS",
    queues: [
      { tab: "LEADS_GE_CP_ADULTOS M", identity: { motivo: true } },
      { tab: "LEADS_OR_CP", identity: { motivo: true } },
      { tab: "LEADS_JORNADA_1", identity: { nino: true } },
    ],
    // `LEADS` (34 columns, the same header as Bárbara Lizaur) is the ONLY tab
    // the app writes for this clinic: the owner's single lead tab, aligned by
    // name, so his own columns stay his.
    note: "the app writes only LEADS (34 columns, aligned by name); the owner's other tabs are never written",
  },
  {
    clinic: "dentalara",
    sheetId: "1TaTVk-G-WGbAHD_JEVXnxX68ukNaJeNFxYJN-gm9MxU",
    ingestaTab: "LEADS",
    queues: [{ tab: "LEADS_CAMPAÑA XX", identity: { motivo: true } }],
    note: "reclutamiento usa grillas propias (LEADS_RRHH_*): fuera de este contrato",
  },
  {
    clinic: "kp-dental",
    sheetId: "1rx9kyOhd6Rv8gg_BVhO3S5zvN95HYpCjwMK6C3nOE4U",
    ingestaTab: "LEADS",
    // Las dos sedes siguen declaradas como cola histórica: la pestaña existe en
    // la hoja y toda clínica declara al menos una cola. La app ya NO la escribe
    // ni la lee (una sola `LEADS` de 34 columnas, decisión del dueño 2026-12).
    queues: [{ tab: "LEADS_IMPLANTES", identity: {} }],
    note: "la app escribe SÓLO `LEADS` (34 columnas del estándar, alineada por nombre); LEADS_IMPLANTES y las pestañas por sede quedan congeladas como histórico",
  },
] as const;

/** Registry lookup by clinic. */
export function clinicSheet(clinic: string): ClinicSheet | undefined {
  return CLINIC_SHEETS.find((entry) => entry.clinic === clinic);
}
