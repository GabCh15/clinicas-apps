import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  IMPLANTE_VARIANTS,
  SANCHEZ_IMPLANTES_COPY,
  type ImplanteVariant,
} from "../src/content/sanchez-implantes";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

describe("PR2 familia implantes: riesgo heredado _clinics fuera de pages/", () => {
  it("no existe src/pages/_clinics (no genera rutas publicas /_clinics/*)", () => {
    expect(existsSync(join(root, "src/pages/_clinics"))).toBe(false);
  });

  it("los parciales viven en src/clinics/ (fuera del router)", () => {
    expect(existsSync(join(root, "src/clinics/goi/implantes.astro"))).toBe(true);
    expect(existsSync(join(root, "src/clinics/sanchez-arranz/implantes.astro"))).toBe(true);
  });

  it("el router implantes.astro importa desde src/clinics, no desde pages/_clinics", () => {
    const router = read("src/pages/implantes.astro");
    expect(router).toMatch(/src\/clinics|..\/clinics/);
    expect(router).not.toMatch(/_clinics/);
  });
});

describe("PR2 content map: 5 variants familia implantes", () => {
  const expected: ImplanteVariant[] = ["agosto", "a1", "a2", "a3", "a4"];

  it("expone exactamente las 5 variants", () => {
    expect([...IMPLANTE_VARIANTS].sort()).toEqual([...expected].sort());
    for (const v of expected) {
      expect(SANCHEZ_IMPLANTES_COPY[v], `variant ${v}`).toBeDefined();
    }
  });

  it("cada variant trae H1, heroSub, submit y waPrefill propios (replica fiel WP)", () => {
    const h1s = new Set<string>();
    const submits = new Set<string>();
    for (const v of expected) {
      const c = SANCHEZ_IMPLANTES_COPY[v];
      expect(c.slug.length).toBeGreaterThan(0);
      expect(c.title).toMatch(/Sanchez Arranz/);
      expect(c.h1.length).toBeGreaterThan(10);
      expect(c.heroSub.length).toBeGreaterThan(10);
      expect(c.submit.length).toBeGreaterThan(3);
      expect(c.waPrefill).toMatch(/^https:\/\/wa\.me\/34683265008\?text=/);
      h1s.add(c.h1);
      submits.add(c.submit);
    }
    // H1: 5 distintos. Submit: WP repite el de a1 en a2 (fiel al original) → 4 distintos
    expect(h1s.size).toBe(5);
    expect(submits.size).toBe(4);
    expect(SANCHEZ_IMPLANTES_COPY.a1.submit).toBe(SANCHEZ_IMPLANTES_COPY.a2.submit);
  });

  it("submits originales WP por variant", () => {
    expect(SANCHEZ_IMPLANTES_COPY.agosto.submit).toBe("QUIERO VISITAROS");
    expect(SANCHEZ_IMPLANTES_COPY.a1.submit).toBe("PEDIR MI VALORACIÓN GRATUITA");
    expect(SANCHEZ_IMPLANTES_COPY.a2.submit).toBe("PEDIR MI VALORACIÓN GRATUITA");
    expect(SANCHEZ_IMPLANTES_COPY.a3.submit).toBe("RESERVAR MI VISITA GRATUITA");
    expect(SANCHEZ_IMPLANTES_COPY.a4.submit).toBe("AGENDA TU VISITA");
  });

  it("H1 originales WP por variant", () => {
    expect(SANCHEZ_IMPLANTES_COPY.a1.h1).toMatch(/Perder un diente no duele/);
    expect(SANCHEZ_IMPLANTES_COPY.a2.h1).toMatch(/No estarás solo en este proceso/);
    expect(SANCHEZ_IMPLANTES_COPY.a3.h1).toMatch(/Recupera tu sonrisa sin meses de espera/);
    expect(SANCHEZ_IMPLANTES_COPY.a4.h1).toMatch(/Quiero ayudarte a recuperar tu sonrisa/);
    expect(SANCHEZ_IMPLANTES_COPY.agosto.h1).toMatch(/adaptando tu vida/);
  });

  it("cada variant trae secciones no vacias con copy fiel (oferta + cierre)", () => {
    for (const v of expected) {
      const c = SANCHEZ_IMPLANTES_COPY[v];
      expect(c.sections.length).toBeGreaterThanOrEqual(4);
      const kinds = c.sections.map((s) => s.kind);
      expect(kinds).toContain("offer");
      expect(kinds).toContain("closing");
    }
  });

  it("consent WP por familia (agosto revision gratuita / lp reserva visita)", () => {
    expect(SANCHEZ_IMPLANTES_COPY.agosto.consent).toMatch(/Revisión Gratuita/);
    expect(SANCHEZ_IMPLANTES_COPY.a1.consent).toMatch(/reservar una visita/);
  });
});

describe("PR2 layout + paginas finas (contrato archivo)", () => {
  const pages: Array<[string, ImplanteVariant]> = [
    ["src/clinics/sanchez-arranz/implantes.astro", "agosto"],
    ["src/pages/lp-a1-no-esperes-a-que-empeore.astro", "a1"],
    ["src/pages/lp-a2-vuelve-a-sonreir.astro", "a2"],
    ["src/pages/lp-a3-solucion-rapida.astro", "a3"],
    ["src/pages/lp-a4-especialista-que-acompana.astro", "a4"],
  ];

  it("existen layout compartido y las 5 paginas", () => {
    expect(existsSync(join(root, "src/layouts/ImplantesSanchezLayout.astro"))).toBe(true);
    for (const [p] of pages) {
      expect(existsSync(join(root, p)), p).toBe(true);
    }
  });

  it("cada pagina es fina y delega al layout con su variant", () => {
    for (const [p, v] of pages) {
      const src = read(p);
      expect(src).toMatch(/ImplantesSanchezLayout/);
      expect(src).toContain(`variant="${v}"`);
      expect(src.split("\n").length).toBeLessThan(30);
    }
  });

  it("el layout renderiza hero+oferta+form por familia+WA-float con pixel intacto", () => {
    const layout = read("src/layouts/ImplantesSanchezLayout.astro");
    for (const needle of [
      "LandingLayout",
      "FormLeadSanchez",
      "<h1",
      "waPrefill",
      'id="formulario"',
      "SANCHEZ_IMPLANTES_COPY",
      "Clínica Sánchez Arranz",
    ]) {
      expect(layout).toContain(needle);
    }
  });

  it("ninguna pagina implantes usa hotlink WP (assets locales)", () => {
    for (const [p] of pages) {
      expect(read(p)).not.toMatch(/clinicasanchezarranz\.com\/wp-content/);
    }
    expect(read("src/layouts/ImplantesSanchezLayout.astro")).not.toMatch(
      /clinicasanchezarranz\.com\/wp-content/,
    );
  });
});

describe("PR2 form por familia: campos agosto + redirect TKP", () => {
  it("FormLeadSanchez soporta horario/situacion/documento + slug (agosto) sin romper jornada", () => {
    const form = read("src/components/FormLeadSanchez.astro");
    for (const needle of [
      'name="horario"',
      'name="situacion"',
      'name="documento"',
      "data-slug",
      'fields',
    ]) {
      expect(form).toContain(needle);
    }
    // redirect unificado intacto + mapeo backend intacto
    expect(form).toMatch(/\/tkp-implantes/);
    expect(form).toMatch(/name="nombre"/);
    expect(form).toMatch(/name="telefono"/);
    expect(form).toMatch(/name="email"/);
    expect(form).toMatch(/name="consent"/);
    expect(form).toMatch(/buildLeadPayload/);
  });
});
