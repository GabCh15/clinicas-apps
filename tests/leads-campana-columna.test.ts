import { describe, expect, it } from "vitest";
import type { LeadRow } from "../functions/api/adapters/base";
import { CAMPAIGN_LABELS, campaignLabel } from "../functions/api/_lib/campanas";
import { ingestaRowValues } from "../functions/api/_lib/ingestaCanonica";
import { SHEET_INGESTA_BASE, requiredIngestaHeader } from "../functions/api/_lib/sheetContract";

/**
 * The consolidated `LEADS` tab must show a readable campaign name next to the
 * raw campaign id, so the owner reads "GOI | ALINEADORES | …" instead of a
 * 18-digit number. `UTM_CAMPAIGN` keeps the raw id untouched and the label
 * travels in a NEW last column, `CAMPAÑA`.
 */

/** The 11 columns `LEADS` already had, in their exact order and positions. */
const HEADER_BEFORE_CAMPANA = [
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
];

/**
 * Campaign id verified in this repository:
 * - id: `campaigns/planes/goi-alineadores.yaml` (line 3, "la campaña 120250361176390097")
 * - live name: `tests/campana-dry-run.test.ts` ("Valores leídos de la API para la
 *   campaña viva 120250361176390097 ("GOI | ALINEADORES | ABO 15 | Landing | NOV2026")")
 */
const GOI_ALINEADORES_ID = "120250361176390097";
const GOI_ALINEADORES_LABEL = "GOI | ALINEADORES | ABO 15 | Landing | NOV2026";

/** A campaign id nobody can verify in this repo: no label may exist for it. */
const UNKNOWN_ID = "99999999999999";

const FECHA_ISO = "2026-11-06T10:20:30.400Z";

const LEAD: LeadRow = {
  nombre: "Ana Pérez",
  telefono: "+34600111222",
  email: "ana@example.com",
  consent: true,
  clinic: "goi",
  slug: "implantes",
  utms: {
    utm_source: "meta",
    utm_medium: "cpc",
    utm_campaign: GOI_ALINEADORES_ID,
    utm_content: "ad-1",
    utm_term: "adset-1",
  },
};

describe("canonical LEADS header · CAMPAÑA is the 12th column", () => {
  it("keeps the existing 11 columns in their exact order and appends CAMPAÑA last", () => {
    const header = requiredIngestaHeader();
    expect(header).toHaveLength(12);
    expect(header).toEqual([...HEADER_BEFORE_CAMPANA, "CAMPAÑA"]);
    expect(header[11]).toBe("CAMPAÑA");
    // The base block IS the header while the landing adds no extra field.
    expect(SHEET_INGESTA_BASE).toEqual(header);
  });
});

describe("campaignLabel · readable name, raw id as fallback", () => {
  it("returns the readable label for a campaign id verified in this repo", () => {
    expect(campaignLabel(GOI_ALINEADORES_ID)).toBe(GOI_ALINEADORES_LABEL);
    expect(CAMPAIGN_LABELS[GOI_ALINEADORES_ID]).toBe(GOI_ALINEADORES_LABEL);
    // Trimming does not lose the mapping.
    expect(campaignLabel(`  ${GOI_ALINEADORES_ID}  `)).toBe(GOI_ALINEADORES_LABEL);
  });

  it("returns the raw id for an unknown campaign: visible, never blank, never invented", () => {
    expect(CAMPAIGN_LABELS[UNKNOWN_ID]).toBeUndefined();
    expect(campaignLabel(UNKNOWN_ID)).toBe(UNKNOWN_ID);
  });

  it("returns an empty string for an empty id", () => {
    expect(campaignLabel("")).toBe("");
    expect(campaignLabel("   ")).toBe("");
    expect(campaignLabel(undefined)).toBe("");
    expect(campaignLabel(null)).toBe("");
  });
});

describe("canonical LEADS row · label travels as the 12th value", () => {
  it("writes the readable label next to the raw campaign id", () => {
    const values = ingestaRowValues("goi", LEAD, FECHA_ISO);
    expect(values).toHaveLength(12);
    expect(values[0]).toMatch(/^goi-[0-9a-f]{16}$/);
    expect(values[8]).toBe(GOI_ALINEADORES_ID);
    expect(values[11]).toBe(GOI_ALINEADORES_LABEL);
  });

  it("keeps an unknown campaign id visible instead of leaving the label blank", () => {
    const values = ingestaRowValues("goi", { ...LEAD, utms: { ...LEAD.utms, utm_campaign: ` ${UNKNOWN_ID} ` } }, FECHA_ISO);
    expect(values[8]).toBe(UNKNOWN_ID);
    expect(values[11]).toBe(UNKNOWN_ID);
  });

  it("leaves both campaign cells empty when the lead carries no campaign", () => {
    const values = ingestaRowValues("goi", { ...LEAD, utms: { utm_source: "meta" } }, FECHA_ISO);
    expect(values).toHaveLength(12);
    expect(values[8]).toBe("");
    expect(values[11]).toBe("");
  });
});
