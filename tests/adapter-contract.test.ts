import { describe, expect, it, vi } from "vitest";
import type { LeadAdapter, LeadRow } from "../functions/api/adapters/base";

function sampleRow(overrides: Partial<LeadRow> = {}): LeadRow {
  return {
    nombre: "Test User",
    telefono: "+34600111222",
    consent: true,
    clinic: "goi",
    utms: { utm_source: "meta", utm_medium: "cpc" },
    ...overrides,
  };
}

describe("LeadAdapter contract (persistLead)", () => {
  it("persistLead resolves void and receives full LeadRow + env", async () => {
    const spy = vi.fn(async (_row: LeadRow, _env: Record<string, string>) => {});
    const adapter: LeadAdapter = { persistLead: spy };
    const row = sampleRow();
    const env = { SHEET_ID_GOI: "sheet-123" };
    await adapter.persistLead(row, env);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(row, env);
  });

  it("supports optional fbc/fbp/lead_id/step/estado without breaking contract", async () => {
    const spy = vi.fn(async () => {});
    const adapter: LeadAdapter = { persistLead: spy };
    const row = sampleRow({
      fbc: "fb.1.123.abc",
      fbp: "fb.1.456.def",
      lead_id: "lead-1",
      step: 1,
      estado: "nuevo",
      email: "t@example.com",
    });
    await adapter.persistLead(row, {});
    expect(spy).toHaveBeenCalledTimes(1);
    const received = spy.mock.calls[0][0] as LeadRow;
    expect(received.consent).toBe(true);
    expect(received.utms["utm_source"]).toBe("meta");
    expect(received.lead_id).toBe("lead-1");
  });
});
