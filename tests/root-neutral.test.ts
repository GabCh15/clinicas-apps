import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { rootPageCopyFor } from "../src/config/clinic";

/**
 * The ROOT page (`/`) of every clinic deployment must be neutral.
 *
 * Meta read the shared clinic domains as "Health and wellness" because every root
 * rendered the treatment headline (`<clinic> — implantes`) in title, meta
 * description and h1. Ads never point at `/` (their destinations are /implantes,
 * /jornada-implantes-octubre and /reclutamiento-*), so the root talks about the
 * clinic itself and keeps lead capture through FormLead's opt-in neutral consent
 * variant. The slug is allowed to appear; nothing else dental may.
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
] as const;

/** Meta's health classification smells any of these outside the clinic slug. */
const BLOCKLIST = [
  "implante",
  "dental",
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

/** Visible text of the neutral consent label (anchor text inlined). */
const NEUTRAL_CONSENT =
  "Acepto la política de privacidad y quiero que se comuniquen conmigo para agendar una cita (RGPD).";

/** Visible text of today's default consent label, the one other pages still render. */
const DEFAULT_CONSENT =
  "Acepto la política de privacidad y quiero que se comuniquen conmigo para agendar una Revisión Gratuita en Clínica Dental Goi en Ciudad Real (RGPD).";

const rootPage = readFileSync(join(SRC, "pages/index.astro"), "utf8");
const formLead = readFileSync(join(SRC, "components/FormLead.astro"), "utf8");

const readSrc = (path: string) => readFileSync(join(SRC, path), "utf8");

/** The clinic slug is the only permitted occurrence of a blocklisted word. */
function blocklistHits(text: string, clinic: string): string[] {
  const haystack = text.toLowerCase().split(clinic.toLowerCase()).join("");
  return BLOCKLIST.filter((word) => haystack.includes(word));
}

function astroFilesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((entry) => entry.endsWith(".astro"))
    .map((entry) => join(dir, entry));
}

describe("root page copy is neutral for every clinic", () => {
  it.each([...ROOT_CLINICS])("%s: h1 is the slug only and no treatment word leaks", (clinic) => {
    const copy = rootPageCopyFor(clinic);
    const served = [copy.title, copy.description, copy.h1, copy.intro].join("\n");

    expect(copy.h1.toLowerCase()).toBe(clinic);
    expect(served.toLowerCase()).toContain(clinic);
    expect(blocklistHits(served, clinic)).toEqual([]);
  });

  it("resolves through the clinic allowlist and asks for the neutral consent", () => {
    expect(rootPageCopyFor("goi").consentVariant).toBe("neutral");
    expect(() => rootPageCopyFor("unknown-xxx")).toThrow(/Unknown clinic/);
  });

  it("the page renders the neutral copy, keeps lead capture and links privacy", () => {
    expect(rootPage).toMatch(/rootPageCopyFor/);
    expect(rootPage).toMatch(/<FormLead clinic=\{clinic\} consentVariant=\{root\.consentVariant\} \/>/);
    expect(rootPage).toMatch(/href=\{privacyHref\}/);
    // The treatment headline stays in the config for the landing routes, but the
    // root must not read it any more.
    expect(rootPage).not.toMatch(/config\.copy\.headline/);
  });
});

describe("FormLead consent variants", () => {
  it("adds the neutral sentence as an opt-in prop", () => {
    expect(formLead).toMatch(/consentVariant\?: "neutral"/);
    expect(formLead).toContain(
      "y quiero que se comuniquen conmigo para agendar una cita (RGPD).",
    );
  });

  it("reuses the existing privacy link markup for both variants", () => {
    const link = formLead.match(/<a href=\{privacyHref\}[^>]*>política de privacidad<\/a>/g) ?? [];
    expect(link).toHaveLength(1);
    expect(link[0]).toContain('class="underline hover:text-neutral-900"');
  });

  it("neutral consent carries no clinic name, city or treatment wording", () => {
    expect(blocklistHits(NEUTRAL_CONSENT, "goi")).toEqual([]);
    expect(NEUTRAL_CONSENT).not.toMatch(/goi|ciudad real|gratuita/i);
  });

  it("keeps today's default consent copy untouched for every other caller", () => {
    expect(formLead).toContain(
      "y quiero que se comuniquen conmigo para agendar una <strong>Revisión Gratuita</strong> en Clínica Dental Goi en <strong>Ciudad Real</strong> (RGPD).",
    );
    expect(DEFAULT_CONSENT).toContain("Clínica Dental Goi en Ciudad Real");
  });

  it("is opt-in: only the root page asks for the neutral variant", () => {
    const callers = astroFilesUnder(SRC).filter((file) =>
      readFileSync(file, "utf8").includes("<FormLead "),
    );
    const neutralCallers = callers.filter((file) =>
      readFileSync(file, "utf8").includes("consentVariant"),
    );

    expect(neutralCallers).toEqual([join(SRC, "pages/index.astro")]);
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
