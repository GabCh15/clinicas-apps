import { describe, expect, it } from "vitest";
import { isAllowedClinic } from "../src/config/clinic";
import { sanitizeUtms, validateLead } from "../functions/api/_lib/validate";

const base = {
  clinic: "goi",
  nombre: "María López",
  telefono: "+34612345678",
  email: "maria@example.com",
  horario: "tarde" as const,
  consent: true as const,
  utms: { utm_source: "meta", utm_medium: "cpc" },
};

describe("validateLead", () => {
  it("accepts a valid lead and keeps the phone as-is (digits only)", () => {
    const r = validateLead({ ...base, telefono: "612 345 678" });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.row.telefono).toBe("612345678");
      expect(r.row.nombre).toBe("María López");
    }
  });

  it("accepts an international phone with leading + as-is", () => {
    const r = validateLead({ ...base, telefono: "+351912345678" });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.row.telefono).toBe("+351912345678");
  });

  it("rejects phones shorter than 6 digits or with letters", () => {
    expect(validateLead({ ...base, telefono: "12345" }).ok).toBe(false);
    expect(validateLead({ ...base, telefono: "61234a678" }).ok).toBe(false);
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

  it("rejects bad email (email is required since goi-implantes)", () => {
    expect(validateLead({ ...base, email: "not-an-email" }).ok).toBe(false);
    expect(validateLead({ ...base, email: "a@b.es" }).ok).toBe(true);
  });

  it("email opcional: ausente o vacio es ok y no persiste email; con formato malo es invalid_email", () => {
    const { email: _e, ...noEmail } = base;
    const missing = validateLead({ ...noEmail });
    expect(missing.ok).toBe(true);
    if (missing.ok) expect(missing.row.email).toBeUndefined();
    const empty = validateLead({ ...base, email: "" });
    expect(empty.ok).toBe(true);
    if (empty.ok) expect(empty.row.email).toBeUndefined();
    const bad = validateLead({ ...base, email: "not-an-email" });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toBe("invalid_email");
  });

  it("requires horario (missing or unknown is invalid_horario)", () => {
    const { horario: _h, ...noHorario } = base;
    const missing = validateLead({ ...noHorario });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error).toBe("invalid_horario");
    const bad = validateLead({ ...base, horario: "noche" });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toBe("invalid_horario");
  });

  it("accepts each HorarioSlot and persists it on the row", () => {
    for (const horario of ["manana", "mediodia", "tarde"] as const) {
      const r = validateLead({ ...base, email: "a@b.es", horario });
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.row.horario).toBe(horario);
    }
  });
});

describe("validateLead doctor-touron (/impl, formulario de un paso)", () => {
  const toron = {
    clinic: "doctor-touron",
    slug: "impl",
    nombre: "Lucía Gil",
    telefono: "612345678",
    email: "lucia@example.com",
    consent: true as const,
    utms: {},
  };

  it("accepts a /impl lead without hijo (optional) and without horario", () => {
    const r = validateLead({ ...toron });
    expect(r.ok).toBe(true);
  });

  it("persists hijo on the row when provided", () => {
    const r = validateLead({ ...toron, hijo: "Hugo, 6 años" });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.row.hijo).toBe("Hugo, 6 años");
  });

  it("email opcional: ausente o vacio es ok; con formato malo es invalid_email", () => {
    const { email: _e, ...noEmail } = toron;
    const missing = validateLead({ ...noEmail });
    expect(missing.ok).toBe(true);
    if (missing.ok) expect(missing.row.email).toBeUndefined();
    const empty = validateLead({ ...toron, email: "" });
    expect(empty.ok).toBe(true);
    if (empty.ok) expect(empty.row.email).toBeUndefined();
    const bad = validateLead({ ...toron, email: "not-an-email" });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toBe("invalid_email");
  });

  it("rejects hijo longer than 120 chars (invalid_hijo)", () => {
    const r = validateLead({ ...toron, hijo: "x".repeat(121) });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe("invalid_hijo");
  });
});


describe("el nombre no se puede saltar", () => {
  // Una fila sin NOMBRE es invisible para el ancla del alta (`filaAnclada`), así
  // que el siguiente lead la sobrescribe y el primero se pierde. Por eso, aunque
  // el formulario de estas landings pida solo el teléfono, la API exige nombre.
  for (const slug of ["alineadores", "navidad"]) {
    it(`rechaza un alta sin nombre en goi/${slug}`, () => {
      const r = validateLead({ ...base, slug, nombre: "" });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toBe("invalid_nombre");
    });
  }

  it("sigue aceptando el paso 2 de Trinidad, que no pide contacto", () => {
    const r = validateLead({
      ...base,
      clinic: "trinidad-fonolla",
      slug: "vuelta-cole",
      step: 2,
      lead_id: "tf-123",
      nombre: "",
      telefono: "",
    });
    // No se afirma que sea válido del todo (depende del paso 2), solo que NO cae
    // por el nombre vacío.
    expect(r.ok === false ? r.error : "ok").not.toBe("invalid_nombre");
  });
});
