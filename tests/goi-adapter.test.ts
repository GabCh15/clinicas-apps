import { describe, expect, it } from "vitest";
import { goiAdapter, leadRowToSheetValues } from "../functions/api/adapters/goi";

const row = {
  nombre: "María López",
  telefono: "+34612345678",
  email: "maria@example.com",
  horario: "tarde" as const,
  consent: true as const,
  clinic: "goi",
  utms: { utm_source: "meta" },
};

describe("goiAdapter", () => {
  it("persists without touching core when SHEET_ID_GOI comes from env", async () => {
    await expect(goiAdapter.persistLead(row, { SHEET_ID_GOI: "sheet-123" })).resolves.toBeUndefined();
  });

  it("throws a PII-free error when the secret is missing", async () => {
    await expect(goiAdapter.persistLead(row, {})).rejects.toThrow(/SHEET_ID_GOI/);
    try {
      await goiAdapter.persistLead(row, {});
    } catch (e) {
      expect(String(e)).not.toContain("612345678");
    }
  });

  it("maps horario to its own Sheet column", () => {
    const values = leadRowToSheetValues(row);
    expect(values.horario).toBe("tarde");
    expect(values.email).toBe("maria@example.com");
    expect(values.consent).toBe("TRUE");
  });

  it("leaves horario empty when the row has none", () => {
    const { horario: _h, ...noHorario } = row;
    expect(leadRowToSheetValues(noHorario).horario).toBe("");
  });
});
