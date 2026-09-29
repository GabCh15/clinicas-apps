import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isLeadPath, shouldFireLead } from "../src/lib/pixel-transitions";

const layout = readFileSync(join(__dirname, "../src/layouts/LandingLayout.astro"), "utf8");
const pixel = readFileSync(join(__dirname, "../src/components/PixelManager.astro"), "utf8");
const form = readFileSync(
  join(__dirname, "../src/components/FormLeadDentalara.astro"),
  "utf8",
);

describe("view transitions dentalara (salto instantáneo paso 2 → gracias)", () => {
  it("LandingLayout habilita <ViewTransitions /> (fallback nativo donde no hay soporte)", () => {
    expect(layout).toMatch(/ViewTransitions/);
    expect(layout).toMatch(/astro:transitions/);
    expect(layout).toMatch(/<ViewTransitions/);
  });

  it("PixelManager re-dispara PageView en cada vista (astro:page-load)", () => {
    expect(pixel).toMatch(/astro:page-load/);
  });

  it("PixelManager mantiene el snippet oficial intacto con el listener", () => {
    expect(pixel).toMatch(/n\.version='2\.0'/);
    expect(pixel).toMatch(/if\(f\.fbq\)return/);
  });

  it("formulario navega por el router con transición (no solo location.href)", () => {
    expect(form).toMatch(/astro:transitions\/client/);
    expect(form).toMatch(/navigate/);
  });
});

describe("isLeadPath (puras, sin mocks)", () => {
  it("gracias-reclutamiento es ruta de Lead", () => {
    expect(isLeadPath("/gracias-reclutamiento")).toBe(true);
  });

  it("rutas legacy siguen siendo Lead (triangulación)", () => {
    expect(isLeadPath("/gracias")).toBe(true);
    // Consolidación 2026-09-29: las TKP murieron (viven en /gracias).
    expect(isLeadPath("/tkp-implantes")).toBe(false);
    expect(isLeadPath("/tkp-jornada-infantil")).toBe(false);
  });

  it("rutas no-gracias no son Lead (con y sin query)", () => {
    expect(isLeadPath("/reclutamiento-tcae")).toBe(false);
    expect(isLeadPath("/gracias-reclutamiento-extra")).toBe(false);
    expect(isLeadPath("/gracias-reclutamiento?lead_ok=1")).toBe(true);
  });
});

describe("shouldFireLead (guard anti-duplicado)", () => {
  it("dispara en gracias con lead_ok y sin haber disparado", () => {
    expect(
      shouldFireLead({ pathname: "/gracias-reclutamiento", leadOk: true, fired: false }),
    ).toBe(true);
  });

  it("NO dispara dos veces (lead_fired ya en 1)", () => {
    expect(
      shouldFireLead({ pathname: "/gracias-reclutamiento", leadOk: true, fired: true }),
    ).toBe(false);
  });

  it("NO dispara sin lead_ok ni fuera de gracias (triangulación)", () => {
    expect(
      shouldFireLead({ pathname: "/gracias-reclutamiento", leadOk: false, fired: false }),
    ).toBe(false);
    expect(
      shouldFireLead({ pathname: "/reclutamiento-tcae", leadOk: true, fired: false }),
    ).toBe(false);
  });
});
