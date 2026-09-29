import { describe, expect, it, vi } from "vitest";
import { handleLeadRequest } from "../functions/api/lead";
import { shouldFireLead } from "../src/lib/lead";
import { getClinicConfig, isAllowedClinic } from "../src/config/clinic";

/**
 * Consolidación 2026-09-29 (sanchez-arranz-jornada, Phase 3.1 + 3.3):
 * gates unitarios — redirect /gracias (rama Sánchez ex-TKP), 500 PII-free sanchez,
 * shouldFireLead acepta /gracias, goi (/gracias) intacto.
 * Pixel directo intacto: sin gate de consentimiento aquí (decisión usuario).
 */

const sanchezBody = {
  clinic: "sanchez-arranz",
  nombre: "Lucía Gil",
  telefono: "612345678",
  email: "lucia@example.com",
  hijo: "Hugo, 6 años",
  consent: true,
  hp: "",
  utms: { utm_source: "meta" },
};

describe("sanchez gates: redirect + 500 PII-free", () => {
  it("POST válido sanchez → 200 redirect /gracias (no /tkp-implantes)", async () => {
    const persistLead = vi.fn().mockResolvedValue(undefined);
    const res = await handleLeadRequest(
      sanchezBody,
      { CLINIC: "sanchez-arranz", SHEET_ID_SANCHEZ_ARRANZ: "sheet-x" },
      { persistLead },
      { ip: "10.9.0.1" },
    );
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, redirect: "/gracias?lead_ok=1" });
    expect(persistLead).toHaveBeenCalledTimes(1);
  });

  it("adapter caído (sin SHEET_ID) → 500 con código útil sin PII sanchez", async () => {
    const persistLead = vi.fn().mockRejectedValue(new Error("missing SHEET_ID_SANCHEZ_ARRANZ"));
    const res = await handleLeadRequest(sanchezBody, { CLINIC: "sanchez-arranz" }, { persistLead }, {
      ip: "10.9.0.2",
    });
    expect(res.status).toBe(500);
    expect(res.json).toEqual({ ok: false, error: "missing SHEET_ID_SANCHEZ_ARRANZ" });
    const blob = JSON.stringify(res.json);
    expect(blob).not.toContain("612345678");
    expect(blob).not.toContain("Lucía");
    expect(blob).not.toContain("lucia@example.com");
    expect(blob).not.toContain("Hugo");
  });

  it("goi intacto: redirect sigue siendo /gracias", async () => {
    const persistLead = vi.fn().mockResolvedValue(undefined);
    const res = await handleLeadRequest(
      { ...sanchezBody, clinic: "goi", horario: "manana" },
      { CLINIC: "goi", SHEET_ID_GOI: "sheet-goi" },
      { persistLead },
      { ip: "10.9.0.3" },
    );
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, redirect: "/gracias?lead_ok=1" });
  });
});

describe("sanchez gates: shouldFireLead + aislamiento CLINIC", () => {
  it("dispara en /gracias solo tras ok backend y 1x", () => {
    expect(shouldFireLead({ path: "/gracias", leadOk: true, alreadyFired: false })).toBe(true);
    // Acceso directo sin lead → NO dispara
    expect(shouldFireLead({ path: "/gracias", leadOk: false, alreadyFired: false })).toBe(false);
    // Re-visita → NO re-dispara
    expect(shouldFireLead({ path: "/gracias", leadOk: true, alreadyFired: true })).toBe(false);
    // Otras rutas nunca (peques sin conversión; landings fuera)
    expect(shouldFireLead({ path: "/gracias-vuelta-peques", leadOk: true, alreadyFired: false })).toBe(false);
    expect(shouldFireLead({ path: "/vuelta-cole", leadOk: true, alreadyFired: false })).toBe(false);
  });

  it("goi intacto: /gracias sigue disparando tras ok", () => {
    expect(shouldFireLead({ path: "/gracias", leadOk: true, alreadyFired: false })).toBe(true);
    expect(shouldFireLead({ path: "/gracias", leadOk: false, alreadyFired: false })).toBe(false);
  });

  it("allowlist incluye sanchez-arranz con pixel propio; goi sin cambios", () => {
    expect(isAllowedClinic("sanchez-arranz")).toBe(true);
    expect(isAllowedClinic("goi")).toBe(true);
    expect(getClinicConfig("sanchez-arranz").pixelId).toBe("1937574170277776");
    expect(getClinicConfig("goi").pixelId).toBe("1004549135289397");
  });
});
