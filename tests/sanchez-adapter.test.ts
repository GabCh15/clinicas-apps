import { afterEach, describe, expect, it } from "vitest";
import {
  SANCHEZ_SHEET_HEADER,
  SANCHEZ_SHEET_TAB_DEFAULT,
  leadRowToSanchezValues,
  resetSanchezFetch,
  sanchezArranzAdapter,
  setSanchezFetch,
} from "../functions/api/adapters/sanchez-arranz";

const row = {
  nombre: "Lucía Gil",
  telefono: "+34612345678",
  email: "lucia@example.com",
  hijo: "Hugo, 6 años",
  edad: "7-o-mas" as const,
  consent: true as const,
  clinic: "sanchez-arranz",
  utms: { utm_source: "meta" },
};

describe("sanchezArranzAdapter", () => {
  afterEach(() => resetSanchezFetch());

  it("targets the LEADS_JORNADA tab with a 6-col header ending in HIJO, EDAD", () => {
    expect(SANCHEZ_SHEET_TAB_DEFAULT).toBe("LEADS_JORNADA");
    expect(SANCHEZ_SHEET_HEADER).toEqual(["FECHA", "NOMBRE", "MÓVIL", "EMAIL", "HIJO", "EDAD"]);
  });

  it("maps hijo into HIJO and blanks EDAD (edad never persists, only routing)", () => {
    expect(leadRowToSanchezValues(row, "2025-05-01T00:00:00.000Z")).toEqual([
      "2025-05-01T00:00:00.000Z",
      "Lucía Gil",
      "+34612345678",
      "lucia@example.com",
      "Hugo, 6 años",
      "",
    ]);
  });

  it("leaves HIJO/EDAD empty when absent (implantes y formularios sin filtro intactos)", () => {
    const { hijo: _h, edad: _e, ...sinOpcionales } = row;
    const values = leadRowToSanchezValues(sinOpcionales, "f");
    expect(values[4]).toBe("");
    expect(values[5]).toBe("");
    expect(values).toHaveLength(SANCHEZ_SHEET_HEADER.length);
  });

  it("throws a PII-free error when the secret is missing", async () => {
    // SHEET_ID vive en código (SANCHEZ_ARRANZ_SHEET_ID_DEFAULT): sin env solo falta la SA.
    await expect(sanchezArranzAdapter.persistLead(row, {})).rejects.toThrow(
      /GOOGLE_SA_JSON/,
    );
    try {
      await sanchezArranzAdapter.persistLead(row, {});
    } catch (e) {
      expect(String(e)).not.toContain("612345678");
      expect(String(e)).not.toContain("Lucía");
    }
  });

  it("no-ops without touching Google when SHEETS_MOCK=1 (local/dev)", async () => {
    let calls = 0;
    setSanchezFetch(async () => {
      calls += 1;
      return Response.json({});
    });
    await expect(
      sanchezArranzAdapter.persistLead(row, { SHEETS_MOCK: "1" }),
    ).resolves.toBeUndefined();
    expect(calls).toBe(0);
  });
});
