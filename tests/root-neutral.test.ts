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
 * /jornada-implantes-octubre and /reclutamiento-*), so the root only carries the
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
  "template",
] as const;

/** Clinics whose contact data is verified in `PRIVACY_CONTROLLERS`. */
const VERIFIED_CLINICS = ["goi", "sanchez-arranz", "dentalara"] as const;

/** Clinics with no verified contact data: identity and privacy link only. */
const UNVERIFIED_CLINICS = [
  "fades",
  "doctor-touron",
  "barbara-lizaur",
  "trinidad-fonolla",
  "template",
] as const;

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

/** Visible text of the single consent sentence every landing still renders. */
const CLINIC_CONSENT =
  "Acepto la política de privacidad y quiero que se comuniquen conmigo para agendar una Revisión Gratuita en Clínica Dental Goi en Ciudad Real (RGPD).";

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
    expect(blocklistHits(served, clinic)).toEqual([]);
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

  it.each([...UNVERIFIED_CLINICS])("%s: renders no address, email or phone", (clinic) => {
    const copy = rootPageCopyFor(clinic);
    const served = servedRootText(clinic);

    expect(copy.contact).toEqual([]);
    expect(served).not.toContain("@");
    expect(served).not.toMatch(/\d{3}/);
    expect(served).not.toMatch(/calle|\bc\/|avenida|plaza/i);
  });
});

describe("FormLead is back to its single clinic-specific consent", () => {
  it("no longer knows about the neutral variant", () => {
    expect(formLead).not.toMatch(/consentVariant/);
    expect(formLead).not.toMatch(/isNeutralConsent/);
    expect(formLead).not.toContain("agendar una cita (RGPD)");
  });

  it("keeps the clinic-specific consent sentence", () => {
    expect(formLead).toContain(
      "y quiero que se comuniquen conmigo para agendar una <strong>Revisión Gratuita</strong> en Clínica Dental Goi en <strong>Ciudad Real</strong> (RGPD).",
    );
    expect(CLINIC_CONSENT).toContain("Clínica Dental Goi en Ciudad Real");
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
  it("/implantes still renders the Goi treatment headline", () => {
    const page = readSrc("clinics/goi/implantes.astro");

    expect(page).toContain("Implantes dentales en Ciudad Real");
    expect(page).toMatch(/Revisi[oó]n gratuita/);
  });

  it("/jornada-implantes-octubre still renders the Doctor Tourón dental review copy", () => {
    const page = readSrc("pages/jornada-implantes-octubre.astro");

    expect(page).toContain("Jornada de revisión dental");
    expect(page.toLowerCase()).toContain("dientes");
  });
});
