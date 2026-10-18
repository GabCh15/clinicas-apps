import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildLeadPayload } from "../src/lib/lead";
import { isSlugAllowed } from "../src/config/clinic";
import { validateLead } from "../functions/api/_lib/validate";
import {
  SANCHEZ_TAB_IMPLANTES,
  SANCHEZ_TAB_INFANTIL,
  SANCHEZ_TAB_VUELTA_COLE,
  SANCHEZ_IMPLANTES_HEADER,
  clearSanchezMock,
  getSanchezMock,
  leadRowToImplantesValues,
  resolveSanchezTab,
  sanchezArranzAdapter,
} from "../functions/api/adapters/sanchez-arranz";

/**
 * PR1 (sanchez-arranz-lote, Phase 1): resolution por CLINIC + adapter
 * extendido (tabs por familia, mock) + tipos/campos por familia.
 * TDD RED: este archivo referencia producción que aún NO existe
 * (resolveSanchezTab, tabs, mock keyed, consulta/situacion/documento/slug,
 * isSlugAllowed) y por tanto falla hasta el GREEN.
 */

const implanteRow = {
  nombre: "Ana Ruiz",
  telefono: "+34612345678",
  email: "ana@example.com",
  slug: "lp-a2",
  consulta: "Implante unitario",
  situacion: "Me falta un diente",
  documento: "DNI" as const,
  consent: true as const,
  clinic: "sanchez-arranz",
  utms: { utm_source: "meta" },
};

describe("resolveSanchezTab (tab por familia)", () => {
  it("mapea familia implantes (implantes, lp-a1..a4) a LEADS IMPLANTES", () => {
    expect(SANCHEZ_TAB_IMPLANTES).toBe("LEADS IMPLANTES");
    for (const slug of ["implantes", "lp-a1", "lp-a2", "lp-a3", "lp-a4"]) {
      expect(resolveSanchezTab({ ...implanteRow, slug })).toBe("LEADS IMPLANTES");
    }
  });

  it("mapea familia infantil + slug ausente a LEADS_JORNADA (vuelta-cole tiene pestaña propia)", () => {
    expect(SANCHEZ_TAB_INFANTIL).toBe("LEADS_JORNADA");
    expect(SANCHEZ_TAB_VUELTA_COLE).toBe("LEADS_VUELTA AL COLE");
    const { slug: _s, ...noSlug } = implanteRow;
    expect(resolveSanchezTab({ ...implanteRow, slug: "vuelta-cole" })).toBe(SANCHEZ_TAB_VUELTA_COLE);
    expect(resolveSanchezTab({ ...implanteRow, slug: "jornada-infantil" })).toBe("LEADS_JORNADA");
    expect(noSlug.nombre).toBe("Ana Ruiz"); // usa el resto sin slug
    expect(resolveSanchezTab({ slug: undefined })).toBe("LEADS_JORNADA");
  });
});

describe("leadRowToImplantesValues", () => {
  it("ordena columnas según el prefijo vivo (motivo = consulta || situacion)", () => {
    const values = leadRowToImplantesValues(implanteRow, "2026-08-01T00:00:00.000Z");
    expect(values).toEqual([
      "2026-08-01T00:00:00.000Z",
      "Implante unitario",
      "Ana Ruiz",
      "+34612345678",
      "ana@example.com",
    ]);
    // documento/slug quedan solo en la fila bruta LEADS, no en la cola.
    expect(values).not.toContain("DNI");
    expect(values).not.toContain("lp-a2");
    expect(values).toHaveLength(SANCHEZ_IMPLANTES_HEADER.length);
  });

  it("cae a SITUACION y deja opcionales vacíos cuando están ausentes", () => {
    const { consulta: _c, email: _e, ...situacionOnly } = implanteRow;
    expect(leadRowToImplantesValues(situacionOnly, "f")).toEqual([
      "f",
      "Me falta un diente",
      "Ana Ruiz",
      "+34612345678",
      "",
    ]);
    const { consulta: _c2, situacion: _s2, documento: _d, ...minimal } = implanteRow;
    const values = leadRowToImplantesValues(minimal, "f");
    expect(values).toHaveLength(SANCHEZ_IMPLANTES_HEADER.length);
    expect(values).not.toContain(undefined);
    expect(values[1]).toBe("");
  });
});

describe("sanchez mock por tab (SHEETS_MOCK=1)", () => {
  it("registra la fila en el store del tab de su familia sin tocar red", async () => {
    clearSanchezMock();
    await sanchezArranzAdapter.persistLead(implanteRow, { SHEETS_MOCK: "1" });
    const stored = getSanchezMock(SANCHEZ_TAB_IMPLANTES);
    expect(stored).toHaveLength(1);
    expect(stored[0].slug).toBe("lp-a2");
    expect(stored[0].documento).toBe("DNI");
    expect(getSanchezMock(SANCHEZ_TAB_INFANTIL)).toHaveLength(0);
  });

  it("separa tabs: infantil no contamina implantes", async () => {
    clearSanchezMock();
    const { slug: _s, ...jornada } = implanteRow;
    await sanchezArranzAdapter.persistLead(jornada, { SHEETS_MOCK: "1" });
    expect(getSanchezMock(SANCHEZ_TAB_INFANTIL)).toHaveLength(1);
    expect(getSanchezMock(SANCHEZ_TAB_IMPLANTES)).toHaveLength(0);
  });
});

describe("validateLead campos por familia", () => {
  it("acepta consulta/situacion/documento/slug opcionales en sanchez", () => {
    const r = validateLead({
      clinic: "sanchez-arranz",
      nombre: "Ana Ruiz",
      telefono: "612345678",
      email: "ana@example.com",
      slug: "lp-a2",
      consulta: "Implante unitario",
      situacion: "Me falta un diente",
      documento: "DNI",
      consent: true,
      utms: {},
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.row.slug).toBe("lp-a2");
      expect(r.row.consulta).toBe("Implante unitario");
      expect(r.row.situacion).toBe("Me falta un diente");
      expect(r.row.documento).toBe("DNI");
    }
  });

  it("rechaza documento fuera del enum", () => {
    const r = validateLead({
      clinic: "sanchez-arranz",
      nombre: "Ana Ruiz",
      telefono: "612345678",
      email: "ana@example.com",
      documento: "PASAPORTE",
      consent: true,
      utms: {},
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe("invalid_documento");
  });
});

describe("buildLeadPayload campos por familia", () => {
  it("propaga consulta/situacion/documento/slug y triangula con ausencia", () => {
    const full = buildLeadPayload({
      clinic: "sanchez-arranz",
      nombre: "Ana Ruiz",
      telefono: "612345678",
      email: "ana@example.com",
      slug: "lp-a2",
      consulta: "Implante unitario",
      situacion: "Me falta un diente",
      documento: "DNI",
      consent: true,
      query: "",
      cookieHeader: "",
    });
    expect(full.slug).toBe("lp-a2");
    expect(full.consulta).toBe("Implante unitario");
    expect(full.situacion).toBe("Me falta un diente");
    expect(full.documento).toBe("DNI");
    const minimal = buildLeadPayload({
      clinic: "sanchez-arranz",
      nombre: "Ana Ruiz",
      telefono: "612345678",
      email: "ana@example.com",
      consent: true,
      query: "",
      cookieHeader: "",
    });
    expect(minimal.consulta).toBeUndefined();
    expect(minimal.situacion).toBeUndefined();
    expect(minimal.documento).toBeUndefined();
    expect(minimal.slug).toBeUndefined();
  });
});

describe("page-resolution por CLINIC (contrato archivo)", () => {
  const root = join(__dirname, "..");
  const read = (p: string) => readFileSync(join(root, p), "utf8");

  it("implantes.astro delega a src/clinics según CLINIC sin copy propio", () => {
    const router = read("src/pages/implantes.astro");
    expect(router).toMatch(/clinics\/goi\/implantes/);
    expect(router).toMatch(/clinics\/sanchez-arranz\/implantes/);
    expect(router).toMatch(/sanchez-arranz/);
    expect(router).not.toMatch(/_clinics/);
    expect(router).not.toMatch(/CIUDAD REAL SIN PERSONAS/);
  });

  it("copy GOI vive intacto en src/clinics/goi/implantes.astro", () => {
    const goi = read("src/clinics/goi/implantes.astro");
    expect(goi).toMatch(/Vecino de Ciudad Real/);
    expect(goi).toMatch(/CIUDAD REAL SIN PERSONAS SUFRIENDO POR SU BOCA/);
    expect(goi).toMatch(/<FormLead/);
  });

  it("SA implantes viste stub con layout variant agosto (PR2)", () => {
    const sa = read("src/clinics/sanchez-arranz/implantes.astro");
    expect(sa).toMatch(/ImplantesSanchezLayout/);
    expect(sa).toContain('variant="agosto"');
  });

  it("[slug].astro aplica allowlist por CLINIC con 404 a slug ajeno", () => {
    const dyn = read("src/pages/[slug].astro");
    expect(dyn).toMatch(/isSlugAllowed/);
    expect(dyn).toMatch(/404/);
  });
});
describe("isSlugAllowed (router por CLINIC)", () => {
  it("404 slug ajeno: lp-a* solo existe en sanchez-arranz", () => {
    expect(isSlugAllowed("goi", "lp-a1-no-esperes-a-que-empeore")).toBe(false);
    expect(isSlugAllowed("sanchez-arranz", "lp-a1-no-esperes-a-que-empeore")).toBe(true);
    expect(isSlugAllowed("sanchez-arranz", "lp-a2-vuelve-a-sonreir")).toBe(true);
    expect(isSlugAllowed("sanchez-arranz", "lp-a3-solucion-rapida")).toBe(true);
    expect(isSlugAllowed("sanchez-arranz", "lp-a4-especialista-que-acompana")).toBe(true);
    expect(isSlugAllowed("sanchez-arranz", "vuelta-cole")).toBe(true);
    expect(isSlugAllowed("goi", "vuelta-cole")).toBe(false);
  });

  it("implantes convive: ambas clínicas lo resuelven, resto legacy intacto", () => {
    expect(isSlugAllowed("goi", "implantes")).toBe(true);
    expect(isSlugAllowed("sanchez-arranz", "implantes")).toBe(true);
    expect(isSlugAllowed("goi", "jornada-infantil")).toBe(true);
    expect(isSlugAllowed("goi", "tkp-implantes")).toBe(true);
  });
});
