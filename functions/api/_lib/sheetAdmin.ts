/**
 * Sheet materialization: turns the declaration (`sheetContract.CLINIC_SHEETS`)
 * into concrete Google Sheets API requests, so a spreadsheet always matches the
 * code. The rule this module exists to enforce:
 *
 *   the code declares the sheet; the sheet never declares the code.
 *
 * Nothing here performs I/O: the builders are pure and unit-tested, so the same
 * plan can be printed (dry-run), asserted in a canary, or applied.
 */
import {
  type ClinicQueue,
  type ClinicSheet,
  type QueueIdentity,
  SHEET_INGESTA_BASE,
  SHEET_LANDING_FIELD_ORDER,
  SHEET_LANDING_FIELDS,
  SHEET_QUEUE_WORKFLOW,
  ingestaExtraFields,
  planSheetMigration,
  requiredQueueHeader,
} from "./sheetContract";

/** RGB as the Sheets API expects it (0..1 per channel). */
export interface TabColor {
  red: number;
  green: number;
  blue: number;
}

/** Parse `#rrggbb` into the Sheets API shape. */
export function hexToTabColor(hex: string): TabColor {
  const clean = hex.replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) throw new Error(`color inválido: ${hex}`);
  return {
    red: parseInt(clean.slice(0, 2), 16) / 255,
    green: parseInt(clean.slice(2, 4), 16) / 255,
    blue: parseInt(clean.slice(4, 6), 16) / 255,
  };
}

/** Category of work a tab holds; it decides the colour, like the sheets already do. */
export type SheetCategory = "ingesta" | "implantes" | "infantil" | "estetica" | "peques" | "metricas";

/**
 * Palette measured on 2026-10-18 and kept as the clinics already recognise it:
 * green = implants, pink = kids, yellow = ingesta. `estetica` is new and gets
 * orange, the only colour of the family still free.
 */
export const SHEET_PALETTE: Readonly<Record<SheetCategory, string>> = {
  ingesta: "#e1fa00",
  implantes: "#00ff00",
  infantil: "#ff4cc3",
  estetica: "#ff9900",
  peques: "#cc0000",
  metricas: "#ff00ff",
};

/**
 * Category of a queue, derived from its tab name and identity: this is the only
 * place where "which colour" is decided, so two clinics with the same kind of
 * queue look the same and the palette is not a per-clinic opinion.
 */
export function queueCategory(tab: string, identity: QueueIdentity): SheetCategory {
  if (/EST[EÉ]TICA/i.test(tab)) return "estetica";
  if (identity.nino) return "infantil";
  return "implantes";
}

/** Full header of a NEW queue tab: canonical identity prefix + recommended working block. */
export function newQueueHeader(identity: QueueIdentity): string[] {
  return [...requiredQueueHeader(identity), ...SHEET_QUEUE_WORKFLOW];
}

/** Full header of the ingesta tab: universal base + the clinic's landing fields. */
export function newIngestaHeader(queues: readonly ClinicQueue[]): string[] {
  return [...SHEET_INGESTA_BASE, ...ingestaExtraFields(queues)];
}

/** A tab the declaration expects to exist. */
export interface DeclaredTab {
  title: string;
  role: "ingesta" | "cola";
  /** Header a NEW tab is born with. */
  header: string[];
  /** Header an EXISTING tab must satisfy (its prefix, not the recommended block). */
  required: string[];
  category: SheetCategory;
  identity?: QueueIdentity;
}

/** Every tab a clinic must have, ingesta first, then its queues in declared order. */
export function declaredTabs(clinic: ClinicSheet): DeclaredTab[] {
  const tabs: DeclaredTab[] = [];
  if (clinic.ingestaTab) {
    const ingestaHeader = newIngestaHeader(clinic.queues);
    tabs.push({
      title: clinic.ingestaTab,
      role: "ingesta",
      header: ingestaHeader,
      required: ingestaHeader,
      category: "ingesta",
    });
  }
  for (const queue of clinic.queues) {
    tabs.push({
      title: queue.tab,
      role: "cola",
      header: newQueueHeader(queue.identity),
      required: requiredQueueHeader(queue.identity),
      category: queueCategory(queue.tab, queue.identity),
      identity: queue.identity,
    });
  }
  return tabs;
}

/** What the materialization plan says about one declared tab. */
export interface TabPlan {
  title: string;
  role: "ingesta" | "cola";
  /** Declared header (what the tab must have). */
  header: string[];
  category: SheetCategory;
  state: "presente" | "falta";
  /** Column work when the tab exists (names only; values are never moved here). */
  renames: string[];
  additions: string[];
}

/** Materialization plan for one clinic: what exists, what must be created, what drifts. */
export interface ClinicPlan {
  clinic: string;
  sheetId: string;
  tabs: TabPlan[];
  missing: string[];
  /** Code points at a tab that does not exist and is not declared either. */
  brokenTab?: string;
}

/**
 * Compare the declaration with the live tab list and the live headers.
 * `liveTitles` is every tab that exists; `liveHeaders` maps tab title → row 1
 * (a tab that exists with an empty row 1 has no entry and counts as all-missing).
 */
export function planClinicMaterialization(
  clinic: ClinicSheet,
  liveTitles: readonly string[] = [],
  liveHeaders: Readonly<Record<string, readonly string[]>> = {},
): ClinicPlan {
  // The Sheets API resolves tab titles case-insensitively for ranges, so match
  // the same way here instead of reporting a phantom missing tab.
  const titlesLower = new Set(liveTitles.map((title) => title.toLowerCase()));
  const headersLower = new Map(Object.entries(liveHeaders).map(([title, header]) => [title.toLowerCase(), header]));

  const tabs: TabPlan[] = declaredTabs(clinic).map((declared) => {
    const lower = declared.title.toLowerCase();
    const exists = titlesLower.has(lower) || headersLower.has(lower);
    if (!exists) return { ...declared, state: "falta", renames: [], additions: [] };
    const plan = planSheetMigration(headersLower.get(lower) ?? [], declared.required, declared.role);
    return {
      ...declared,
      state: "presente",
      renames: plan.renames.map((rename) => `${rename.from} → ${rename.to}`),
      additions: plan.additions,
    };
  });

  return {
    clinic: clinic.clinic,
    sheetId: clinic.sheetId,
    tabs,
    missing: tabs.filter((tab) => tab.state === "falta").map((tab) => tab.title),
    brokenTab: clinic.brokenTab,
  };
}

/** Google Sheets API request that creates a tab with its colour and frozen header. */
export function buildCreateTabRequest(title: string, category: SheetCategory) {
  return {
    addSheet: {
      properties: {
        title,
        tabColor: hexToTabColor(SHEET_PALETTE[category]),
        gridProperties: { frozenRowCount: 1 },
      },
    },
  };
}

/** Requests that freeze the header of an existing tab (non-destructive). */
export function buildFreezeHeaderRequests(sheetId: number): unknown[] {
  return [
    {
      updateSheetProperties: {
        properties: { sheetId, gridProperties: { frozenRowCount: 1 } },
        fields: "gridProperties.frozenRowCount",
      },
    },
  ];
}

/** Landing fields a clinic declares, in canonical order (for docs/reports). */
export function clinicLandingFields(clinic: ClinicSheet): string[] {
  const present = ingestaExtraFields(clinic.queues);
  return SHEET_LANDING_FIELD_ORDER.filter((field) => present.includes(SHEET_LANDING_FIELDS[field])).map(
    (field) => SHEET_LANDING_FIELDS[field],
  );
}
