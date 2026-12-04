import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleLeadRequest, olvidarReenvios } from "../functions/api/lead";

// La memoria de reenvíos vive en el proceso: sin esto, un test silencia al siguiente.
beforeEach(() => {
  olvidarReenvios();
});

const validBody = {
  clinic: "goi",
  nombre: "María López",
  telefono: "+34612345678",
  email: "maria@example.com",
  horario: "tarde",
  consent: true,
  utms: { utm_source: "meta" },
};

function env(extra: Record<string, string | undefined> = {}) {
  return { CLINIC: "goi", SHEET_ID_GOI: "sheet-123", ...extra } as Record<string, string | undefined>;
}

describe("handleLeadRequest", () => {
  it("persists via adapter and returns {ok, redirect} on valid lead", async () => {
    const persistLead = vi.fn().mockResolvedValue(undefined);
    const res = await handleLeadRequest(validBody, env(), { persistLead });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, redirect: "/gracias?lead_ok=1" });
    expect(persistLead).toHaveBeenCalledTimes(1);
    const row = persistLead.mock.calls[0][0];
    expect(row.telefono).toBe("+34612345678");
    expect(row.utms).toEqual({ utm_source: "meta" });
  });

  it("returns 200-false without persisting on honeypot spam", async () => {
    const persistLead = vi.fn().mockResolvedValue(undefined);
    const res = await handleLeadRequest({ ...validBody, hp: "bot" }, env(), { persistLead });
    expect(res.status).toBe(200);
    // La página es la misma, pero SIN `lead_ok=1`: si el alta no se guardó, Meta
    // no puede contar una conversión (antes el spam convertía en ocho clínicas).
    expect(res.json).toEqual({ ok: true, redirect: "/gracias" });
    expect(JSON.stringify(res.json)).not.toContain("lead_ok=1");
    expect(persistLead).not.toHaveBeenCalled();
  });

  it("returns 400 for unknown clinic or invalid data, without PII in error", async () => {
    const persistLead = vi.fn().mockResolvedValue(undefined);
    const bad = await handleLeadRequest({ ...validBody, clinic: "evil" }, env(), { persistLead });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.json)).not.toContain("612345678");
    expect(JSON.stringify(bad.json)).not.toContain("María");
    expect(persistLead).not.toHaveBeenCalled();
  });

  it("returns 500 when SHEET secret is missing and tolerates lead_id/step", async () => {
    const persistLead = vi.fn().mockRejectedValue(new Error("missing SHEET_ID_GOI"));
    const res = await handleLeadRequest(
      { ...validBody, lead_id: "abc", step: 2, estado: "nuevo" },
      { CLINIC: "goi" },
      { persistLead },
    );
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.json)).not.toContain("612345678");
  });
});
