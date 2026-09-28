import { describe, expect, it } from "vitest";
import {
  buildLeadPayload,
  collectUtms,
  getConsent,
  leadErrorMessage,
  readCookie,
  shouldFireLead,
} from "./lead";

const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];

describe("collectUtms", () => {
  it("keeps only UTM allowlist keys from the query string", () => {
    const utms = collectUtms("?utm_source=meta&utm_medium=cpc&evil=1&utm_campaign=imp");
    expect(utms).toEqual({ utm_source: "meta", utm_medium: "cpc", utm_campaign: "imp" });
  });

  it("returns empty object when no UTMs present", () => {
    expect(collectUtms("?foo=bar")).toEqual({});
  });

  it("exposes the allowlist for reuse", () => {
    expect(UTM_KEYS.length).toBe(5);
  });
});

describe("readCookie", () => {
  it("reads fbc/fbp values from a cookie header string", () => {
    expect(readCookie("a=1; _fbc=fb.1.123; _fbp=fb.1.456", "_fbc")).toBe("fb.1.123");
    expect(readCookie("a=1; _fbc=fb.1.123; _fbp=fb.1.456", "_fbp")).toBe("fb.1.456");
  });

  it("returns undefined for missing cookies", () => {
    expect(readCookie("a=1", "_fbc")).toBeUndefined();
    expect(readCookie("", "_fbc")).toBeUndefined();
  });
});

describe("buildLeadPayload", () => {
  it("assembles POST payload with clinic, fields, honeypot, UTMs and fbc/fbp", () => {
    const payload = buildLeadPayload({
      clinic: "goi",
      nombre: "María López",
      telefono: "+34612345678",
      consent: true,
      hp: "",
      query: "?utm_source=meta&utm_medium=cpc&evil=x",
      cookieHeader: "_fbc=fb.1.123; _fbp=fb.1.456",
    });
    expect(payload).toMatchObject({
      clinic: "goi",
      nombre: "María López",
      telefono: "+34612345678",
      consent: true,
      hp: "",
      utms: { utm_source: "meta", utm_medium: "cpc" },
      fbc: "fb.1.123",
      fbp: "fb.1.456",
    });
    expect(payload.utms).not.toHaveProperty("evil");
  });

  it("omits fbc/fbp when cookies are absent", () => {
    const payload = buildLeadPayload({
      clinic: "goi",
      nombre: "Ana",
      telefono: "612345678",
      consent: true,
      query: "",
      cookieHeader: "",
    });
    expect(payload.fbc).toBeUndefined();
    expect(payload.fbp).toBeUndefined();
  });

  it("blocks submit client-side without consent", () => {
    const payload = buildLeadPayload({
      clinic: "goi",
      nombre: "Ana",
      telefono: "612345678",
      consent: false,
      query: "",
      cookieHeader: "",
    });
    expect(payload.consent).toBe(false);
  });
});

describe("buildLeadPayload horario", () => {
  it("passes through a valid HorarioSlot", () => {
    const payload = buildLeadPayload({
      clinic: "goi",
      nombre: "Ana",
      telefono: "612345678",
      email: "ana@example.com",
      horario: "tarde",
      consent: true,
      query: "",
      cookieHeader: "",
    });
    expect(payload.horario).toBe("tarde");
  });

  it("passes through each HorarioSlot value", () => {
    for (const horario of ["manana", "mediodia", "tarde"] as const) {
      const payload = buildLeadPayload({
        clinic: "goi",
        nombre: "Ana",
        telefono: "612345678",
        email: "ana@example.com",
        horario,
        consent: true,
        query: "",
        cookieHeader: "",
      });
      expect(payload.horario).toBe(horario);
    }
  });
});

describe("buildLeadPayload hijo (sanchez-arranz)", () => {
  it("passes through hijo when provided", () => {
    const payload = buildLeadPayload({
      clinic: "sanchez-arranz",
      nombre: "Lucía Gil",
      telefono: "612345678",
      email: "lucia@example.com",
      hijo: "Hugo, 6 años",
      consent: true,
      query: "",
      cookieHeader: "",
    });
    expect(payload.hijo).toBe("Hugo, 6 años");
  });

  it("omits hijo when absent or blank", () => {
    const base = {
      clinic: "sanchez-arranz",
      nombre: "Lucía Gil",
      telefono: "612345678",
      email: "lucia@example.com",
      consent: true,
      query: "",
      cookieHeader: "",
    } as const;
    expect(buildLeadPayload({ ...base }).hijo).toBeUndefined();
    expect(buildLeadPayload({ ...base, hijo: "   " }).hijo).toBeUndefined();
  });
});

describe("shouldFireLead", () => {
  it("fires Lead only on /gracias after a backend-ok redirect", () => {
    expect(shouldFireLead({ path: "/gracias", leadOk: true, alreadyFired: false })).toBe(true);
  });

  it("never fires twice, off-path, or without backend ok", () => {
    expect(shouldFireLead({ path: "/gracias", leadOk: true, alreadyFired: true })).toBe(false);
    expect(shouldFireLead({ path: "/", leadOk: true, alreadyFired: false })).toBe(false);
    expect(shouldFireLead({ path: "/gracias", leadOk: false, alreadyFired: false })).toBe(false);
  });
});

describe("leadErrorMessage", () => {
  it("maps backend error codes to friendly messages", () => {
    expect(leadErrorMessage("invalid_telefono")).toMatch(/teléfono/i);
    expect(leadErrorMessage("invalid_nombre")).toMatch(/nombre/i);
    expect(leadErrorMessage("invalid_email")).toMatch(/email/i);
    expect(leadErrorMessage("invalid_consent")).toMatch(/consentimiento/i);
    expect(leadErrorMessage("invalid_horario")).toMatch(/horario/i);
  });

  it("falls back to a generic message for unknown codes", () => {
    expect(leadErrorMessage("whatever")).toMatch(/inténtalo/i);
    expect(leadErrorMessage(undefined)).toMatch(/inténtalo/i);
  });
});

describe("buildLeadPayload edad (vuelta-cole)", () => {
  it("passes through the edad tramo and omits it when absent (implantes intact)", () => {
    const baseInput = {
      clinic: "sanchez-arranz",
      nombre: "Lucía Gil",
      telefono: "612345678",
      email: "lucia@example.com",
      consent: true,
      query: "",
      cookieHeader: "",
    } as const;
    expect(buildLeadPayload({ ...baseInput, edad: "6-o-menos" }).edad).toBe("6-o-menos");
    expect(buildLeadPayload({ ...baseInput, edad: "7-o-mas" }).edad).toBe("7-o-mas");
    expect(buildLeadPayload({ ...baseInput }).edad).toBeUndefined();
  });

  it("maps invalid_edad to a friendly message", () => {
    expect(leadErrorMessage("invalid_edad")).toMatch(/edad/i);
  });
});

describe("buildLeadPayload relaxed (vuelta-cole: solo teléfono obligatorio)", () => {
  it("omite email vacío y conserva nombre vacío para que el backend lo acepte", () => {
    const payload = buildLeadPayload({
      clinic: "sanchez-arranz",
      nombre: "",
      telefono: "612345678",
      email: "",
      slug: "vuelta-cole",
      edad: "7-o-mas",
      consent: true,
      query: "",
      cookieHeader: "",
    });
    expect(payload.nombre).toBe("");
    expect(payload).not.toHaveProperty("email");
    expect(payload.telefono).toBe("612345678");
    expect(payload.edad).toBe("7-o-mas");
  });

  it("conserva email no vacío (se valida en cliente solo si viene)", () => {
    const payload = buildLeadPayload({
      clinic: "sanchez-arranz",
      nombre: "",
      telefono: "612345678",
      email: "lucia@example.com",
      slug: "vuelta-cole",
      edad: "7-o-mas",
      consent: true,
      query: "",
      cookieHeader: "",
    });
    expect(payload.email).toBe("lucia@example.com");
  });
});

describe("getConsent", () => {
  it("returns granted/denied/unknown from a stored value", () => {
    expect(getConsent("granted")).toBe("granted");
    expect(getConsent("denied")).toBe("denied");
    expect(getConsent(null)).toBe("unknown");
    expect(getConsent("whatever")).toBe("unknown");
  });
});
