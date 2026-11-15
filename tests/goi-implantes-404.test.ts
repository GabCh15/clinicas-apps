import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

const page = read("src/pages/impl.astro");
const legacy = read("src/pages/implantes.astro");

/** Clinic -> component the router must wire to that clinic's own landing. */
const CLINIC_LANDINGS: Record<string, string> = {
  "sanchez-arranz": "SanchezImplantes",
  fades: "FadesImplantes",
  "doctor-touron": "DoctorTouronImplantes",
  "barbara-lizaur": "BarbaraLizaurImplantes",
  "trinidad-fonolla": "TrinidadFonollaImplantes",
  dentalara: "DentalaraImplantes",
  template: "TemplateImplantes",
};

const GUARD = "if (!IMPLANTES_CLINICS.includes(clinic))";

/** The router allowlist, as the router itself declares it. */
function routerAllowlist(): string[] {
  const start = page.indexOf("const IMPLANTES_CLINICS");
  const block = page.slice(start, page.indexOf("];", start));
  return (block.match(/"([a-z-]+)"/g) ?? []).map((entry) => entry.replace(/"/g, ""));
}

describe("GOI no longer publishes the implants landing (/impl)", () => {
  it("the route answers 404 for the goi clinic", () => {
    expect(page).toContain('if (clinic === "goi") return new Response("Not found", { status: 404 });');
  });

  it("the 404 is decided before any landing renders", () => {
    const guard = page.indexOf('if (clinic === "goi") return new Response("Not found"');
    const render = page.indexOf("{clinic ===");
    expect(guard).toBeGreaterThan(-1);
    expect(render).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(render);
  });

  it("every other clinic stays wired to its own landing", () => {
    const allowlist = routerAllowlist();
    expect(allowlist.length).toBeGreaterThan(0);
    expect([...allowlist].sort()).toEqual([...Object.keys(CLINIC_LANDINGS)].sort());
    for (const [clinic, component] of Object.entries(CLINIC_LANDINGS)) {
      expect(page, `clinic ${clinic}`).toContain(`clinic === "${clinic}" ? <${component} />`);
    }
  });

  it("the GOI landing component is gone from the repository", () => {
    expect(existsSync(join(root, "src/clinics/goi/implantes.astro"))).toBe(false);
    expect(page).not.toMatch(/GoiImplantes/);
    expect(page).not.toMatch(/clinics\/goi\/implantes/);
  });

  it("the fallback for a clinic without its own landing is a 404", () => {
    expect(page).toContain(GUARD);
    // The allowlist guard runs before anything is rendered and answers 404.
    const guard = page.indexOf(GUARD);
    const render = page.indexOf("{clinic ===");
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(render);
    expect(page.slice(guard)).toMatch(/return new Response\("Not found", \{ status: 404 \}\);/);
    // The final branch renders nothing, so an unlisted clinic can never fall
    // back to another clinic's landing.
    expect(page).toMatch(/: null\}\s*$/);
  });

  it("the peques flow stays untouched", () => {
    const peques = read("src/pages/peques.astro");
    expect(peques).toContain("goi");
    expect(peques).toContain("404");
  });

  it("the old /implantes route renders no landing at all: it only redirects", () => {
    // Ninguna clínica (GOI incluida) puede volver a publicar aquí su landing.
    expect(legacy).not.toMatch(/clinics\//);
    expect(legacy).not.toMatch(/Implantes/);
    expect(legacy).not.toContain('{clinic ===');
    expect(legacy).toContain("status: 301");
    expect(legacy).toContain("Location: `/impl${query}`");
  });
});
