import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { shouldFireLead } from "../src/lib/lead";
import { isSlugAllowed } from "../src/config/clinic";
import { resolveSanchezTab, SANCHEZ_TAB_IMPLANTES, SANCHEZ_TAB_INFANTIL, SANCHEZ_TAB_VUELTA_COLE } from "../functions/api/adapters/sanchez-arranz";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

describe("PR3 vuelta-cole dedicada fiel (orden WP, kid-name sin horario)", () => {
  it("existe la pagina dedicada", () => {
    expect(existsSync(join(root, "src/pages/vuelta-cole.astro"))).toBe(true);
  });

  it("H1 + submits originales WP", () => {
    const src = read("src/pages/vuelta-cole.astro");
    expect(src).toContain("Que tu peque empiece el curso con la mejor de las sonrisas");
    expect(src.match(/QUIERO QUE ME LLAMÉIS/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it("triple form por familia: f68 superior + f12/f13 medio, slug vuelta-cole, kid-name sin campos implantes", () => {
    const src = read("src/pages/vuelta-cole.astro");
    for (const inst of ['instanceId="f68"', 'instanceId="f12"', 'instanceId="f13"']) {
      expect(src).toContain(inst);
    }
    expect(src).toContain('slug="vuelta-cole"');
    expect(src).toContain('variant="superior"');
    // FIDELITY 2026-09-28: kid-name oculto (fields={{ hijo: false }}) por redundante
    // con el radio de edad; sin horario/consulta/situacion/documento
    expect(src).toMatch(/fields=\{\{\s*hijo:\s*false\s*\}\}/);
    expect(src).not.toMatch(/name="horario"|name="situacion"|name="documento"/);
    // consent propio WP vuelta-cole (valoración infantil)
    expect(src).toContain("agendar una valoraci");
  });

  it("10+ secciones en orden WP con assets locales (cero hotlink)", () => {
    const src = read("src/pages/vuelta-cole.astro");
    expect(src.match(/<section/g)?.length).toBeGreaterThanOrEqual(10);
    for (const h2 of [
      "Lo que cuentan otras familias",
      "¿Has visto alguna de estas cosas",
      "Una valoración completa",
      "Septiembre es un buen momento",
      "pensada también para las familias",
      "Primero lo vemos",
    ]) {
      expect(src).toContain(h2);
    }
    // FIDELITY 2026-09-28: estos H2 llevan tags inline del live (<strong>/<em>),
    // asi que se verifican con regex tolerante a tags en vez de toContain literal.
    expect(src).toMatch(/el cuidado[\s\S]{0,60}continúe en casa/);
    expect(src).toMatch(/suficiente[\s\S]{0,60}con la vuelta al cole/);
    for (const img of [
      "/img/sanchez-arranz/Foto-1.png",
      "/img/sanchez-arranz/Foto-2.png",
      "/img/sanchez-arranz/Kit.png",
      "/img/sanchez-arranz/Manchas.png",
      "/img/sanchez-arranz/Torcidos.png",
      "/img/sanchez-arranz/Caries.jpg",
      "/img/sanchez-arranz/Definitivos-y-leche.jpg",
      "/img/sanchez-arranz/Reviews.png",
    ]) {
      expect(src).toContain(img);
    }
    expect(src).not.toMatch(/clinicasanchezarranz\.com\/wp-content/);
    // FIDELITY 2026-09-28: el live usa api.whatsapp.com con texto de campaña
    // (antes wa.me con otro prefill). Verificado via webfetch del live.
    expect(src).toMatch(/api\.whatsapp\.com\/send\?phone=34683265008[^"]*vuelta%20al%20cole/);
  });
});

describe("PR3 gracias sanchez (ex-tkp-jornada-infantil + ex-tkp-implantes, consolidadas en /gracias)", () => {
  it("las TKP borradas no existen; /gracias rama sanchez conserva el contenido", () => {
    expect(existsSync(join(root, "src/pages/tkp-jornada-infantil.astro"))).toBe(false);
    expect(existsSync(join(root, "src/pages/tkp-implantes.astro"))).toBe(false);
    const src = read("src/pages/gracias.astro");
    expect(src).toContain('data-testid="tkp-card"');
    expect(src).toContain("Tu valoración aún no ha sido reservada");
    expect(src).not.toMatch(/<form|<FormLead/);
  });

  it("WA exacto WP jornada + pixel via LandingLayout (rama sanchez de /gracias)", () => {
    const src = read("src/pages/gracias.astro");
    expect(src).toContain("wa.me/34683265008");
    expect(src).toContain("LandingLayout");
    expect(src).not.toMatch(/clinicasanchezarranz\.com\/wp-content/);
  });

  it("PixelManager dispara Lead en /gracias (TKPs muertas, sin duplicados)", () => {
    const pm = read("src/components/PixelManager.astro");
    expect(pm).toContain("/gracias");
    // Solo comentarios históricos pueden nombrar las rutas muertas; la
    // lógica isLeadPath ya no las lista.
    expect(pm).not.toMatch(/clean === "\/tkp-jornada-infantil"/);
    expect(pm).not.toMatch(/clean === "\/tkp-implantes"/);
  });

  it("shouldFireLead acepta /gracias solo tras ok y 1x; TKP muertas y resto intacto", () => {
    expect(shouldFireLead({ path: "/gracias", leadOk: true, alreadyFired: false })).toBe(true);
    expect(shouldFireLead({ path: "/gracias", leadOk: false, alreadyFired: false })).toBe(false);
    expect(shouldFireLead({ path: "/gracias", leadOk: true, alreadyFired: true })).toBe(false);
    // TKP muertas: ya no disparan
    expect(shouldFireLead({ path: "/tkp-jornada-infantil", leadOk: true, alreadyFired: false })).toBe(false);
    expect(shouldFireLead({ path: "/tkp-implantes", leadOk: true, alreadyFired: false })).toBe(false);
    expect(shouldFireLead({ path: "/vuelta-cole", leadOk: true, alreadyFired: false })).toBe(false);
  });
});

describe("PR3 verify lote: tabs con slugs WP completos + assets + aislamiento", () => {
  it("slugs WP completos LP mapean a LEADS IMPLANTES (no caen a infantil)", () => {
    expect(SANCHEZ_TAB_IMPLANTES).toBe("LEADS IMPLANTES");
    for (const slug of [
      "implantes",
      "lp-a1-no-esperes-a-que-empeore",
      "lp-a2-vuelve-a-sonreir",
      "lp-a3-solucion-rapida",
      "lp-a4-especialista-que-acompana",
    ]) {
      expect(resolveSanchezTab({ slug })).toBe(SANCHEZ_TAB_IMPLANTES);
    }
    expect(resolveSanchezTab({ slug: "vuelta-cole" })).toBe(SANCHEZ_TAB_VUELTA_COLE);
    expect(resolveSanchezTab({ slug: "jornada-infantil" })).toBe(SANCHEZ_TAB_INFANTIL);
    expect(resolveSanchezTab({ slug: undefined })).toBe(SANCHEZ_TAB_INFANTIL);
  });

  it("assets restantes vendored en public/ (locales, sin hotlink)", () => {
    for (const f of [
      "Foto-1.png",
      "Foto-2.png",
      "Kit.png",
      "Manchas.png",
      "Torcidos.png",
      "Caries.jpg",
      "Definitivos-y-leche.jpg",
      "Reviews.png",
      "Reviews-2.png",
    ]) {
      expect(existsSync(join(root, "public/img/sanchez-arranz", f)), f).toBe(true);
    }
  });

  it("gates aislamiento goi: parcial retirado, slug ajeno 404, SA habilitado", () => {
    expect(existsSync(join(root, "src/clinics/goi/implantes.astro"))).toBe(false);
    expect(isSlugAllowed("goi", "lp-a1-no-esperes-a-que-empeore")).toBe(false);
    expect(isSlugAllowed("goi", "vuelta-cole")).toBe(false);
    expect(isSlugAllowed("sanchez-arranz", "vuelta-cole")).toBe(true);
  });

  it("los 7 submits del lote redirigen a /gracias (form base unificado, ex-TKP)", () => {
    const form = read("src/components/FormLeadSanchez.astro");
    expect(form).toMatch(/\/gracias\?lead_ok=1/);
    expect(form).not.toMatch(/\/tkp-implantes/);
    const vuelta = read("src/pages/vuelta-cole.astro");
    expect(vuelta).toContain("FormLeadSanchez");
  });
});
