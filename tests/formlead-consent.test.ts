/**
 * Consent sentence of the shared `FormLead`.
 *
 * It used to be written for Goi only ("Revisión Gratuita en Clínica Dental Goi
 * en Ciudad Real") and rendered verbatim on every clinic that mounts the form,
 * promising a free review the other landings do not offer.
 *
 * It is now clinic-driven: the name comes from `PRIVACY_CONTROLLERS` (the same
 * source `/privacidad` prints) and the purpose is the neutral "agendar una cita".
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PRIVACY_CONTROLLERS } from "../src/lib/privacy";

const formLead = readFileSync(join(__dirname, "../src/components/FormLead.astro"), "utf8");

/** Name the component must resolve for that clinic, as the component resolves it. */
function nameFor(clinic: string): string {
  return PRIVACY_CONTROLLERS[clinic]?.name ?? "la clínica";
}

/**
 * Visible text of the consent sentence, built the way the browser receives it:
 * Astro strips the tags and interpolates the clinic name.
 */
function consentTextFor(clinic: string): string {
  const label = formLead.slice(formLead.indexOf('for="lead-consent"'));
  const body = label.slice(label.indexOf(">") + 1, label.indexOf("</label>"));
  return body
    .replace(/<a\b[^>]*>/g, "")
    .replace(/<\/a>/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/\{clinicName\}/g, nameFor(clinic))
    .replace(/\s+/g, " ")
    .trim();
}

const CLINICS = [
  "goi",
  "sanchez-arranz",
  "dentalara",
  "fades",
  "doctor-touron",
  "trinidad-fonolla",
  "barbara-lizaur",
  "kp-dental",
];

describe("FormLead consent is clinic-driven", () => {
  it.each(CLINICS)("%s: names the clinic and asks for an appointment", (clinic) => {
    const text = consentTextFor(clinic);

    expect(text).toContain(nameFor(clinic));
    expect(text).toContain("agendar una cita");
    expect(text).toContain("política de privacidad");
    expect(text).toContain("(RGPD)");
  });

  it.each(CLINICS.filter((clinic) => clinic !== "goi"))(
    "%s: never mentions Goi or Ciudad Real",
    (clinic) => {
      const text = consentTextFor(clinic);

      expect(text).not.toMatch(/\bGoi\b/i);
      expect(text).not.toContain("Ciudad Real");
    },
  );

  it.each(CLINICS)("%s: promises no free review", (clinic) => {
    expect(consentTextFor(clinic)).not.toMatch(/revisi[oó]n gratuita/i);
  });

  it("a clinic without verified data falls back to neutral wording", () => {
    const text = consentTextFor("template");

    expect(text).toContain("agendar una cita en la clínica");
    expect(text).not.toMatch(/\bGoi\b/i);
    expect(text).not.toMatch(/revisi[oó]n gratuita/i);
  });

  it("reuses the shared name source instead of copying a list", () => {
    expect(formLead).toMatch(/from "\.\.\/lib\/privacy"/);
    expect(formLead).toContain("PRIVACY_CONTROLLERS[clinic]");
    expect(formLead).not.toMatch(/const\s+(NOMBRES|MARCAS_CLINICA|CLINIC_NAMES)\b/);
    expect(formLead).not.toContain("Clínica Dental Goi");
  });

  it("keeps the privacy link markup untouched", () => {
    const link = formLead.match(/<a href=\{privacyHref\}[^>]*>política de privacidad<\/a>/g) ?? [];

    expect(link).toHaveLength(1);
    expect(link[0]).toContain('class="underline hover:text-neutral-900"');
  });
});
