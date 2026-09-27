import { describe, expect, it } from "vitest";
import { collectUtms } from "../src/lib/lead";
import { validateLead } from "../functions/api/_lib/validate";
import {
  GOI_SHEET_HEADER,
  leadRowToAppendValues,
  resolveGoiCampaign,
} from "../functions/api/adapters/goi";
import type { LeadRow } from "../functions/api/adapters/base";

function goiRow(overrides: Partial<LeadRow> = {}): LeadRow {
  return {
    nombre: "Ana Ruiz",
    telefono: "+34612345678",
    email: "ana@example.com",
    horario: "manana",
    consent: true,
    clinic: "goi",
    utms: {},
    ...overrides,
  };
}

describe("GOI CAMPAÑA (utm_campaign attribution)", () => {
  it("parses utm_campaign from a query with multiple params", () => {
    expect(collectUtms("?utm_source=meta&utm_medium=cpc&utm_campaign=jornada-imp")).toEqual({
      utm_source: "meta",
      utm_medium: "cpc",
      utm_campaign: "jornada-imp",
    });
  });

  it("returns empty utms when the query has no utm params", () => {
    expect(collectUtms("?foo=1&bar=2")).toEqual({});
    expect(collectUtms("")).toEqual({});
  });

  it("decodes url-encoded campaign values", () => {
    const utms = collectUtms("?utm_campaign=jornada%20implantes%202026");
    expect(resolveGoiCampaign({ ...goiRow(), utms })).toBe("jornada implantes 2026");
  });

  it("resolves the campaign from row.utms with trim", () => {
    expect(resolveGoiCampaign(goiRow({ utms: { utm_campaign: "  promo-x  " } }))).toBe("promo-x");
  });

  it("resolves to empty string when utm_campaign is absent or invalid", () => {
    expect(resolveGoiCampaign(goiRow())).toBe("");
    expect(resolveGoiCampaign(goiRow({ utms: { utm_source: "meta" } }))).toBe("");
  });

  it("truncates campaigns longer than 120 chars", () => {
    const long = "c".repeat(200);
    const out = resolveGoiCampaign(goiRow({ utms: { utm_campaign: long } }));
    expect(out).toHaveLength(120);
    expect(out).toBe("c".repeat(120));
  });

  it("adds CAMPAÑA as the last header column", () => {
    expect(GOI_SHEET_HEADER[GOI_SHEET_HEADER.length - 1]).toBe("CAMPAÑA");
    expect(GOI_SHEET_HEADER).toHaveLength(6);
  });

  it("serializes the campaign in the last position", () => {
    const values = leadRowToAppendValues(goiRow({ utms: { utm_campaign: "jornada-imp" } }));
    expect(values).toHaveLength(GOI_SHEET_HEADER.length);
    expect(values[values.length - 1]).toBe("jornada-imp");
  });

  it("serializes empty campaign without shifting other columns", () => {
    const fecha = "2026-09-27T00:00:00.000Z";
    const values = leadRowToAppendValues(goiRow(), fecha);
    expect(values).toEqual([fecha, "manana", "Ana Ruiz", "+34612345678", "ana@example.com", ""]);
  });

  it("validation never blocks a GOI lead over utm_campaign", () => {
    for (const utms of [{}, { utm_campaign: "promo" }, { utm_campaign: "x".repeat(500) }]) {
      const res = validateLead({
        clinic: "goi",
        nombre: "Ana Ruiz",
        telefono: "612345678",
        email: "ana@example.com",
        horario: "manana",
        consent: true,
        utms,
      });
      expect(res.ok).toBe(true);
    }
  });
});
