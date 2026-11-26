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
    // GOI vuelve a publicar su campaña en /impl; sigue siendo un parcial fuera
    // de pages para no crear rutas públicas accidentales.
    expect(existsSync(join(root, "src/clinics/goi/implantes.astro"))).toBe(true);
    expect(existsSync(join(root, "src/clinics/sanchez-arranz/implantes.astro"))).toBe(true);
  });

  it("el router impl.astro importa desde src/clinics, no desde pages/_clinics", () => {
    const router = read("src/pages/impl.astro");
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

  it("cada variant trae secciones no vacias con copy fiel (oferta solo a1-a4, cierre en todas)", () => {
    for (const v of expected) {
      const c = SANCHEZ_IMPLANTES_COPY[v];
      expect(c.sections.length).toBeGreaterThanOrEqual(4);
      const kinds = c.sections.map((s) => s.kind);
      expect(kinds).toContain("closing");
    }
    // a1-a4 conservan la tarjeta oferta; agosto (post 495) va del form hero al checklist sin oferta
    for (const v of ["a1", "a2", "a3", "a4"] as const) {
      expect(SANCHEZ_IMPLANTES_COPY[v].sections.map((s) => s.kind)).toContain("offer");
    }
    expect(SANCHEZ_IMPLANTES_COPY.agosto.sections.map((s) => s.kind)).not.toContain("offer");
    expect(SANCHEZ_IMPLANTES_COPY.agosto.sections.map((s) => s.kind)).toEqual([
      "acid",
      "numbered",
      "soft",
      "closing",
    ]);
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

describe("PR2 layout fiel WP: barra oferta + form dashed primero + H1 despues", () => {
  it("content map trae oferta + placeholder de nombre por slug (fiel CF7)", () => {
    expect(SANCHEZ_IMPLANTES_COPY.agosto.oferta.length).toBeGreaterThan(10);
    expect(SANCHEZ_IMPLANTES_COPY.a1.oferta).toMatch(/No dejes que el problema crezca/);
    expect(SANCHEZ_IMPLANTES_COPY.a2.oferta).toMatch(/acompaña en cada paso/);
    expect(SANCHEZ_IMPLANTES_COPY.a3.oferta).toMatch(/un solo día/);
    expect(SANCHEZ_IMPLANTES_COPY.a4.oferta).toMatch(/acompaña en cada paso/);
    expect(SANCHEZ_IMPLANTES_COPY.agosto.nombrePlaceholder).toBe("Nombre completo");
    expect(SANCHEZ_IMPLANTES_COPY.a1.nombrePlaceholder).toBe("Nombre completo");
    expect(SANCHEZ_IMPLANTES_COPY.a2.nombrePlaceholder).toBe("Nombre completo");
    expect(SANCHEZ_IMPLANTES_COPY.a3.nombrePlaceholder).toBe("Nombre y apellido");
    expect(SANCHEZ_IMPLANTES_COPY.a4.nombrePlaceholder).toBe("Nombre y apellido");
  });

  it("el layout renderiza oferta + header centrado + form dashed ANTES del H1 (a1-a4); agosto hero fiel post 495", () => {
    const layout = read("src/layouts/ImplantesSanchezLayout.astro");
    for (const needle of [
      "copy.oferta",
      "C/ Progreso, 10",
      "border-dashed",
      "copy.nombrePlaceholder",
      "¿A qué número te llamamos?",
      "Correo electrónico",
      "navySubmit",
    ]) {
      expect(layout).toContain(needle);
    }
    // agosto fiel post 495: rama isAgosto con H1 + heroSub + formulario juntos en sección azul,
    // sin topbar de oferta ni header de clínica
    expect(layout).toMatch(/isAgosto \? \(/);
    expect(layout).toMatch(/sin topbar ni header/);
    const agostoBranch = layout.slice(layout.indexOf("isAgosto ? ("));
    expect(agostoBranch).toMatch(/copy\.h1/);
    expect(agostoBranch).toMatch(/copy\.heroSub/);
    expect(agostoBranch).toMatch(/id="formulario"/);
    // CTAs agosto azules WP (#00a3ff), cierre en sección blanca y footer contacto + legal navy
    expect(layout).toMatch(/00a3ff/);
    expect(layout).toMatch(/bg-\[#082e4f\]/);
    // a1-a4 intactos: header con form ANTES de la sección del H1
    const legacyHeader = layout.indexOf("<header");
    const h1Section = layout.indexOf("DESPUÉS del form");
    expect(legacyHeader).toBeGreaterThan(-1);
    expect(h1Section).toBeGreaterThan(legacyHeader);
  });

  it("el form soporta placeholders exactos + boton navy (jornada intacta por defecto)", () => {
    const form = read("src/components/FormLeadSanchez.astro");
    for (const needle of [
      "nombrePlaceholder",
      "telefonoPlaceholder",
      "emailPlaceholder",
      "navySubmit",
      "bg-[#030F27]",
    ]) {
      expect(form).toContain(needle);
    }
    // defaults jornada intactos
    expect(form).toMatch(/nombrePlaceholder = "Tu nombre"/);
    expect(form).toMatch(/telefonoPlaceholder = "Tu teléfono"/);
    expect(form).toMatch(/navySubmit = false/);
  });
});

describe("PR2 form por familia: campos agosto + redirect TKP", () => {
  it("FormLeadSanchez sin texto libre ni dropdowns medicos: solo contacto neutro + horario/documento", () => {
    const form = read("src/components/FormLeadSanchez.astro");
    for (const needle of [
      'name="horario"',
      'name="documento"',
      "data-slug",
      'fields',
    ]) {
      expect(form).toContain(needle);
    }
    // redirect unificado intacto + mapeo backend intacto
    expect(form).toMatch(/\/gracias\?lead_ok=1/);
    expect(form).not.toMatch(/\/tkp-implantes/);
    expect(form).toMatch(/name="nombre"/);
    expect(form).toMatch(/name="telefono"/);
    expect(form).toMatch(/name="email"/);
    expect(form).toMatch(/name="consent"/);
    expect(form).toMatch(/buildLeadPayload/);
    // Sin textareas libres ni selects de motivo: solo campos neutros.
    expect(form).not.toMatch(/<textarea/);
    expect(form).not.toContain('name="motivo"');
    expect(form).not.toContain('name="consulta"');
    expect(form).not.toContain('name="situacion"');
  });

  it("mapa campo-por-slug RGPD: hijo solo infantil, motivo+documento solo implantes (sin texto libre)", () => {
    const { SANCHEZ_IMPLANTES_COPY: copy } = { SANCHEZ_IMPLANTES_COPY };
    // agosto: motivo + documento, sin hijo
    expect(copy.agosto.form).toMatchObject({
      hijo: false,
      horario: true,
      motivo: true,
      documento: true,
    });
    // a1-a4: horario + motivo, sin documento/hijo
    for (const v of ["a1", "a2", "a3", "a4"] as const) {
      expect(copy[v].form, `variant ${v}`).toMatchObject({
        hijo: false,
        horario: true,
        motivo: true,
        documento: false,
      });
    }
    // el layout propaga el mapa completo al form (hijo apagado en implantes)
    const layout = read("src/layouts/ImplantesSanchezLayout.astro");
    expect(layout).toMatch(/hijo: copy\.form\.hijo/);
    expect(layout).toMatch(/motivo: copy\.form\.motivo/);
  });
});

describe("PR2 forms repetidos: conteo de instancias por slug (fiel CF7 WP)", () => {
  it("layout implantes: 7 usos FormLeadSanchez (o1 y o2 en 2 ramas exclusivas + o3-o5) e instanceIds únicos", () => {
    const layout = read("src/layouts/ImplantesSanchezLayout.astro");
    const usages = layout.match(/<FormLeadSanchez/g) ?? [];
    // o1 vive en 2 ramas mutuamente exclusivas (hero agosto post 495 vs header a1-a4) y o2
    // también (card unificada a3 vs form separado resto); en runtime cada variant renderiza
    // o1 y o2 una sola vez: agosto 1 instancia total, a1-a4 5 (o1-o5)
    expect(usages.length).toBe(7);
    for (const n of ["o1", "o2", "o3", "o4", "o5"]) {
      expect(layout).toContain(`impl-\${variant}-${n}`);
    }
    // o2-o5 solo fuera de agosto (agosto WP form 494 = 1 sola instancia)
    expect(layout).toMatch(/showRepeats/);
    expect(layout).toMatch(/!isAgosto/);
    const gated = layout.match(/showRepeats && \(/g) ?? [];
    expect(gated.length).toBeGreaterThanOrEqual(4);
  });

  it("las instancias comparten props (mismo slug, submit, placeholders, POST /api/lead)", () => {
    const layout = read("src/layouts/ImplantesSanchezLayout.astro");
    expect(layout.match(/slug=\{copy\.slug\}/g)?.length).toBe(7);
    expect(layout.match(/submitLabel=\{copy\.form\.submit\}/g)?.length).toBe(7);
    expect(layout.match(/nombrePlaceholder=\{copy\.nombrePlaceholder\}/g)?.length).toBe(7);
    expect(layout.match(/¿A qué número te llamamos\?/g)?.length).toBe(7);
    const form = read("src/components/FormLeadSanchez.astro");
    expect(form).toMatch(/action="\/api\/lead"/);
    expect(form).toMatch(/data-slug/);
    expect(form).toMatch(/fid = \(base/);
  });

  it("o2 tras offer, o3 tras problem, o4 tras reviews/pre-doctora, o5 en closing", () => {
    const layout = read("src/layouts/ImplantesSanchezLayout.astro");
    expect(layout.indexOf("impl-${variant}-o2")).toBeGreaterThan(layout.indexOf('offer && offer.kind'));
    expect(layout.indexOf("impl-${variant}-o2")).toBeLessThan(layout.indexOf('side && side.kind'));
    expect(layout.indexOf("impl-${variant}-o3")).toBeGreaterThan(layout.indexOf('s.kind === "problem"'));
    expect(layout.indexOf("impl-${variant}-o4")).toBeGreaterThan(layout.indexOf('s.kind === "reviews"'));
    expect(layout.indexOf("impl-${variant}-o5")).toBeGreaterThan(layout.indexOf('s.kind === "closing"'));
    expect(layout.indexOf("impl-${variant}-o4")).toBeLessThan(layout.indexOf('s.kind === "doctor"'));
  });

  it("vuelta-cole: 3 instancias (fiel CF7 f68 x3); jornada-infantil borrada", () => {
    const vuelta = read("src/pages/vuelta-cole.astro");
    expect(vuelta.match(/<FormLeadSanchez/g)?.length).toBe(3);
    expect(vuelta).toContain('instanceId="f68"');
    expect(vuelta).toContain('instanceId="f12"');
    expect(vuelta).toContain('instanceId="f13"');
    // Consolidación 2026-09-29: jornada-infantil borrada (la entrada es vuelta-cole).
    expect(existsSync(join(root, "src/pages/jornada-infantil.astro"))).toBe(false);
  });
});
