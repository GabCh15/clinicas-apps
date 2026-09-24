import { describe, expect, it } from "vitest";
import { isAllowedClinic } from "../src/config/clinic";
import { sanitizeUtms, validateLead } from "../functions/api/_lib/validate";

const base = {
  clinic: "goi",
  nombre: "María López",
  telefono: "+34612345678",
  consent: true as const,
  utms: { utm_source: "meta", utm_medium: "cpc" },
};

describe("validateLead", () => {
  it("accepts a valid ES lead and normalizes local phone to E.164", () => {
    const r = validateLead({ ...base, telefono: "612 345 678" });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.row.telefono).toBe("+34612345678");
      expect(r.row.nombre).toBe("María López");
    }
  });

  it("rejects invalid phone, missing consent, and unknown clinic", () => {
    expect(validateLead({ ...base, telefono: "123" }).ok).toBe(false);
    expect(validateLead({ ...base, consent: false as unknown as true }).ok).toBe(false);
    expect(validateLead({ ...base, clinic: "unknown-xxx" }).ok).toBe(false);
  });

  it("flags honeypot spam and tolerates lead_id/step/estado + fbc/fbp", () => {
    const spam = validateLead({ ...base, hp: "bot-filled" });
    expect(spam.ok).toBe(true);
    if (spam.ok) expect(spam.spam).toBe(true);
    const extra = validateLead({
      ...base,
      lead_id: "abc-123",
      step: 2,
      estado: "nuevo",
      fbc: "fb.1.123",
      fbp: "fb.1.456",
    });
    expect(extra.ok).toBe(true);
    if (extra.ok) {
      expect(extra.row.lead_id).toBe("abc-123");
      expect(extra.row.step).toBe(2);
      expect(extra.row.estado).toBe("nuevo");
      expect(extra.row.fbc).toBe("fb.1.123");
    }
  });

  it("allowlist is the single source of truth for clinics", () => {
    expect(isAllowedClinic("goi")).toBe(true);
    expect(validateLead({ ...base, clinic: "evil';drop" }).ok).toBe(false);
  });

  it("sanitizes UTMs to allowlist and drops unknown keys", () => {
    const utms = sanitizeUtms({ utm_source: "meta", evil: "x", utm_campaign: "imp" });
    expect(utms).toEqual({ utm_source: "meta", utm_campaign: "imp" });
  });

  it("rejects bad email when present but allows missing email", () => {
    expect(validateLead({ ...base, email: "not-an-email" }).ok).toBe(false);
    expect(validateLead({ ...base, email: "a@b.es" }).ok).toBe(true);
  });
});
