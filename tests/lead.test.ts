import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleLeadRequest, olvidarReenvios } from "../functions/api/lead";
import { buildLeadPayload } from "../src/lib/lead";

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

describe("buildLeadPayload · el id de la fila del paso 1 viaja en el alta", () => {
  const base = {
    clinic: "kp-dental",
    nombre: "SMOKE QA",
    telefono: "600820246",
    consent: true,
    query: "?test=1&smoke=1",
    cookieHeader: "",
  };

  it("copia lead_id cuando la página lo tiene (el paso 2 completa ESA fila)", () => {
    const payload = buildLeadPayload({ ...base, step: 2, lead_id: "kp-3036a3c0c18c3ecb" });
    expect(payload.lead_id).toBe("kp-3036a3c0c18c3ecb");
    expect(payload.step).toBe(2);
  });

  it("lo recorta y no lo inventa cuando viene vacío o no viene", () => {
    expect(buildLeadPayload({ ...base, lead_id: "  kp-abc  " }).lead_id).toBe("kp-abc");
    expect(buildLeadPayload({ ...base, lead_id: "   " }).lead_id).toBeUndefined();
    expect(buildLeadPayload({ ...base }).lead_id).toBeUndefined();
    expect("lead_id" in buildLeadPayload({ ...base })).toBe(false);
  });
});
