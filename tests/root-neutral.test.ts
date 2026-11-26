import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { getClinicConfig, rootPageCopyFor } from "../src/config/clinic";
import { PRIVACY_CONTROLLERS } from "../src/lib/privacy";

/**
 * The ROOT page (`/`) of every clinic deployment is a MINIMAL neutral profile.
 *
 * Meta read the shared clinic domains as "Health and wellness" because every root
 * rendered the treatment headline (`<clinic> — implantes`) in title, meta
 * description and h1. Ads never point at `/` (their destinations are /implantes,
 * /jornada-impl-octubre and /reclutamiento-*), so the root only carries the
 * clinic identity, one neutral sentence, the contact data we can prove and a link
 * to the privacy policy. It captures no leads: the form lives in the landings.
 *
 * The slug is allowed to appear; nothing else dental may.
 */

const SRC = join(__dirname, "../src");

const ROOT_CLINICS = [
  "goi",
  "fades",
  "sanchez-arranz",
  "dentalara",
  "doctor-touron",
  "barbara-lizaur",
  "trinidad-fonolla",
  "lahera-dental",
  "template",
] as const;

/** Clinics whose contact data is verified in `PRIVACY_CONTROLLERS`. */
const VERIFIED_CLINICS = [
  "goi",
  "fades",
  "sanchez-arranz",
  "dentalara",
  "doctor-touron",
  "barbara-lizaur",
  "trinidad-fonolla",
  "lahera-dental",
] as const;

/** Clinics with no verified contact data: identity and privacy link only. */
const UNVERIFIED_CLINICS = ["template"] as const;

/** Meta's health classification smells any of these outside the clinic slug. */
const BLOCKLIST = [
  "implante",
  "implantes",
  "dental",
  "dentales",
  "odontolog",
  "dientes",
  "muela",
  "prótesis",
  "protesis",
  "tratamiento",
  "cirugía",
  "cirugia",
  "ortodoncia",
  "salud",
] as const;

/**
 * Visible text of the consent sentence every landing still renders. El nombre
 * sale de `PRIVACY_CONTROLLERS`, igual que en `/privacidad`; la finalidad es la
 * neutra "agendar una cita".
 */
const CLINIC_CONSENT =
  "Acepto la política de privacidad y quiero que se comuniquen conmigo para agendar una cita en Clínica Dental Goi (RGPD).";

const rootPage = readFileSync(join(SRC, "pages/index.astro"), "utf8");
const formLead = readFileSync(join(SRC, "components/FormLead.astro"), "utf8");

const readSrc = (path: string) => readFileSync(join(SRC, path), "utf8");

/** The clinic slug is the only permitted occurrence of a blocklisted word. */
function blocklistHits(text: string, clinic: string): string[] {
  const haystack = text.toLowerCase().split(clinic.toLowerCase()).join("");
  return BLOCKLIST.filter((word) => haystack.includes(word));
}

/** Everything the root actually prints: metadata plus the contact block. */
function servedRootText(clinic: string): string {
  const copy = rootPageCopyFor(clinic);
  const contact = copy.contact.flatMap((line) => [line.label, line.value]);
  return [copy.title, copy.description, copy.h1, copy.intro, ...contact].join("\n");
}

/**
 * The wording the root authors: metadata plus the contact block LABELS.
 *
 * Contact VALUES are verified NAP, checked by the tests below; one of them —
 * Bárbara Lizaur's email domain, `clinicadentalbarbaralizaur.com` — legitimately
 * carries "dental". That is a fact about the clinic, not copy we may rewrite, so
 * the treatment-vocabulary scan runs on what we author and a separate test pins
 * that every other character of the served root is clean.
 */
function authoredRootText(clinic: string): string {
  const copy = rootPageCopyFor(clinic);
  const labels = copy.contact.map((line) => line.label);
  return [copy.title, copy.description, copy.h1, copy.intro, ...labels].join("\n");
}

/** The served root with every verified contact value removed. */
function servedRootWithoutData(clinic: string): string {
  const controller = PRIVACY_CONTROLLERS[clinic];
  const values = [controller?.address, controller?.email, controller?.phone].filter(
    (value): value is string => Boolean(value),
  );
  const whatsapp = getClinicConfig(clinic).whatsapp ?? "";
  if (whatsapp) values.push(`+${whatsapp}`);
  return values.reduce((text, value) => text.split(value).join(""), servedRootText(clinic));
}

function astroFilesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((entry) => entry.endsWith(".astro"))
    .map((entry) => join(dir, entry));
}

describe("root page is a neutral minimal profile", () => {
  it.each([...ROOT_CLINICS])("%s: slug only, no treatment word anywhere", (clinic) => {
    const copy = rootPageCopyFor(clinic);
    const served = servedRootText(clinic);

    expect(copy.h1.toLowerCase()).toBe(clinic);
    expect(copy.title).toBe(`${clinic} | sitio oficial`);
    expect(served.toLowerCase()).toContain(clinic);
    expect(blocklistHits(authoredRootText(clinic), clinic)).toEqual([]);
    // Verified contact values may carry the clinic's own domain ("dental"), but
    // nothing else in the served root may.
    expect(blocklistHits(servedRootWithoutData(clinic), clinic)).toEqual([]);
  });

  it("resolves through the clinic allowlist", () => {
    expect(() => rootPageCopyFor("unknown-xxx")).toThrow(/Unknown clinic/);
  });

  it("splits the clinics into verified-contact and identity-only groups", () => {
    expect([...VERIFIED_CLINICS, ...UNVERIFIED_CLINICS].sort()).toEqual([...ROOT_CLINICS].sort());
  });

  it("does not mount the lead form on the root", () => {
    expect(rootPage).toMatch(/rootPageCopyFor/);
    expect(rootPage).not.toMatch(/FormLead/);
    expect(rootPage).not.toMatch(/<form/i);
    // The treatment headline stays in the config for the landing routes, but the
    // root must not read it any more.
    expect(rootPage).not.toMatch(/config\.copy\.headline/);
  });

  it("keeps the privacy policy link on the root", () => {
    expect(rootPage).toMatch(/href=\{privacyHref\}/);
    expect(rootPage).toContain("Política de privacidad");
  });
});

describe("root contact block only shows verified data", () => {
  it.each([...VERIFIED_CLINICS])("%s: prints the verified controller data", (clinic) => {
    const controller = PRIVACY_CONTROLLERS[clinic];
    expect(controller).toBeDefined();

    const values = rootPageCopyFor(clinic).contact.map((line) => line.value);

    if (controller?.address) expect(values).toContain(controller.address);
    if (controller?.email) expect(values).toContain(controller.email);
    if (controller?.phone) expect(values).toContain(controller.phone);
  });

  it.each([...VERIFIED_CLINICS])("%s: invents no contact data beyond the sources", (clinic) => {
    const controller = PRIVACY_CONTROLLERS[clinic];
    const whatsapp = getClinicConfig(clinic).whatsapp ?? "";
    const verified = new Set(
      [controller?.address, controller?.email, controller?.phone].filter(
        (value): value is string => Boolean(value),
      ),
    );

    for (const line of rootPageCopyFor(clinic).contact) {
      if (line.kind === "whatsapp") {
        expect(whatsapp).not.toBe("");
        expect(line.href).toBe(`https://wa.me/${whatsapp}`);
        continue;
      }
      expect(verified.has(line.value)).toBe(true);
    }
  });

  it.each([...VERIFIED_CLINICS])("%s: never prints the controller name", (clinic) => {
    const controller = PRIVACY_CONTROLLERS[clinic];
    expect(controller).toBeDefined();
    // The name carries "Clínica Dental …", which would put the treatment word
    // back on the root; the slug already identifies the site.
    expect(servedRootText(clinic)).not.toContain(controller?.name ?? "");
  });

  it.each([...UNVERIFIED_CLINICS])("%s: renders no address, email or phone", (clinic) => {
    const copy = rootPageCopyFor(clinic);
    const served = servedRootText(clinic);

    expect(copy.contact).toEqual([]);
    expect(served).not.toContain("@");
    expect(served).not.toMatch(/\d{3}/);
    expect(served).not.toMatch(/calle|\bc\/|avenida|plaza/i);
  });
});

describe("root contact lines match the verified NAP per clinic", () => {
  it("fades: address and email, no phone", () => {
    const lines = rootPageCopyFor("fades").contact;

    expect(lines.map((line) => line.kind)).toEqual(["address", "email"]);
    expect(lines.map((line) => line.value)).toEqual([
      "C/ San Juan Grande 39, 41410 Carmona (Sevilla)",
      "fades@clinicafades.com",
    ]);
    expect(lines.some((line) => line.kind === "phone" || line.kind === "whatsapp")).toBe(false);
  });

  it("doctor-touron: address, phone and WhatsApp on a different line, no email", () => {
    const lines = rootPageCopyFor("doctor-touron").contact;

    expect(lines.map((line) => line.kind)).toEqual(["address", "phone", "whatsapp"]);
    expect(lines.map((line) => line.value)).toEqual([
      "Avenida Juan Carlos I 27, 36600 Vilagarcía de Arousa (Pontevedra)",
      "886 29 33 60",
      "+34672562638",
    ]);
    expect(lines.find((line) => line.kind === "phone")?.href).toBe("tel:+886293360");
    expect(lines.find((line) => line.kind === "whatsapp")?.href).toBe(
      "https://wa.me/34672562638",
    );
    expect(lines.some((line) => line.kind === "email")).toBe(false);
  });

  it("barbara-lizaur: address, phone and email", () => {
    const lines = rootPageCopyFor("barbara-lizaur").contact;

    expect(lines.map((line) => line.kind)).toEqual(["address", "email", "phone"]);
    expect(lines.map((line) => line.value)).toEqual([
      "C. de los Hermanos García Noblejas, 194, Ciudad Lineal, 28037 Madrid",
      "recepcion@clinicadentalbarbaralizaur.com",
      "667 25 79 44",
    ]);
  });

  it("trinidad-fonolla: email and phone, no address", () => {
    const lines = rootPageCopyFor("trinidad-fonolla").contact;

    expect(lines.map((line) => line.kind)).toEqual(["email", "phone"]);
    expect(lines.map((line) => line.value)).toEqual([
      "info@clinicatrinidadfonolla.com",
      "957 48 72 35",
    ]);
    expect(lines.some((line) => line.kind === "address")).toBe(false);
  });

  it("keeps dentalara's WhatsApp deduped against its verified phone", () => {
    const lines = rootPageCopyFor("dentalara").contact;

    expect(lines.map((line) => line.kind)).toEqual(["address", "email", "phone"]);
    expect(lines.map((line) => line.value)).not.toContain("+34613722037");
  });
});

describe("FormLead consent is clinic-driven and neutral", () => {
  it("no longer knows about the neutral variant", () => {
    expect(formLead).not.toMatch(/consentVariant/);
    expect(formLead).not.toMatch(/isNeutralConsent/);
    expect(formLead).not.toContain("agendar una cita (RGPD)");
  });

  it("resolves the clinic name and promises no free review", () => {
    expect(formLead).toContain("PRIVACY_CONTROLLERS[clinic]");
    expect(formLead).toContain("agendar una cita en <strong>{clinicName}</strong> (RGPD)");
    expect(formLead).not.toMatch(/Revisión Gratuita/);
    expect(formLead).not.toContain("Clínica Dental Goi");
    expect(formLead).not.toContain("Ciudad Real");
    expect(CLINIC_CONSENT).toContain("agendar una cita en Clínica Dental Goi (RGPD)");
  });

  it("keeps the privacy link markup untouched", () => {
    const link = formLead.match(/<a href=\{privacyHref\}[^>]*>política de privacidad<\/a>/g) ?? [];
    expect(link).toHaveLength(1);
    expect(link[0]).toContain('class="underline hover:text-neutral-900"');
  });

  it("no caller passes a consent variant any more", () => {
    const callers = astroFilesUnder(SRC).filter((file) =>
      readFileSync(file, "utf8").includes("<FormLead "),
    );
    const withVariant = callers.filter((file) =>
      readFileSync(file, "utf8").includes("consentVariant"),
    );

    expect(callers.length).toBeGreaterThan(0);
    expect(withVariant).toEqual([]);
  });
});

describe("treatment landings keep their copy", () => {
  // GOI no longer publishes /implantes here (its implant traffic lives on
  // lp.clinicadentalgoi.es), so there is no GOI landing copy to keep.

  it("/jornada-impl-octubre still renders the Doctor Tourón dental review copy", () => {
    const page = readSrc("pages/jornada-impl-octubre.astro");

    expect(page).toContain("Jornada de revisión dental");
    expect(page.toLowerCase()).toContain("dientes");
  });
});
