import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { showsConsentBanner } from "../src/config/clinic";

const layout = readFileSync(join(__dirname, "../src/layouts/LandingLayout.astro"), "utf8");
const pixel = readFileSync(join(__dirname, "../src/components/PixelManager.astro"), "utf8");
const comercial = readFileSync(
  join(__dirname, "../src/pages/reclutamiento-comercial.astro"),
  "utf8",
);
const tcae = readFileSync(join(__dirname, "../src/pages/reclutamiento-tcae.astro"), "utf8");
const gracias = readFileSync(
  join(__dirname, "../src/pages/gracias-reclutamiento.astro"),
  "utf8",
);

describe("pixel directo dentalara (sin banner/gateo de consentimiento)", () => {
  it("oculta el banner solo para dentalara", () => {
    expect(showsConsentBanner("dentalara")).toBe(false);
  });

  it("mantiene el banner para el resto de clínicas (goi/fades/sanchez-arranz)", () => {
    expect(showsConsentBanner("goi")).toBe(true);
    expect(showsConsentBanner("fades")).toBe(true);
    expect(showsConsentBanner("sanchez-arranz")).toBe(true);
  });

  it("LandingLayout renderiza ConsentBanner de forma condicional (no global)", () => {
    expect(layout).toMatch(/showsConsentBanner/);
    expect(layout).not.toMatch(/^\s*<ConsentBanner \/>\s*$/m);
  });

  it("PixelManager dispara PageView al cargar sin gate de consentimiento", () => {
    expect(pixel).toMatch(/track.*PageView/);
    expect(pixel).not.toMatch(/cookie_consent/);
    expect(pixel).not.toMatch(/getConsent/);
  });

  it("PixelManager usa el snippet oficial de Meta (stub con queue/version/_fbq/callMethod)", () => {
    expect(pixel).toMatch(/n\.version='2\.0'/);
    expect(pixel).toMatch(/\.queue\.push/);
    expect(pixel).toMatch(/_fbq/);
    expect(pixel).toMatch(/callMethod/);
    expect(pixel).toMatch(/getElementsByTagName/);
    expect(pixel).toMatch(/if\(f\.fbq\)return/);
  });

  it("PixelManager no usa el stub casero (fbq.q con append al head)", () => {
    expect(pixel).not.toMatch(/fbq\.q/);
    expect(pixel).not.toMatch(/document\.head\.appendChild/);
  });

  it("PixelManager mantiene contrato: init con pixelId + PageView + Lead 1x con lead_ok", () => {
    expect(pixel).toMatch(/"init", pixelId/);
    expect(pixel).toMatch(/"track", "PageView"/);
    expect(pixel).toMatch(/"track", "Lead"/);
    expect(pixel).toMatch(/lead_ok/);
    expect(pixel).toMatch(/lead_fired/);
  });
});

describe("fondo crema dentalara (WP #f5efe0, cards blancas)", () => {
  it.each([
    ["reclutamiento-comercial", comercial],
    ["reclutamiento-tcae", tcae],
    ["gracias-reclutamiento", gracias],
  ])("%s usa fondo crema WP y no el gris previo", (_slug, src) => {
    expect(src).toMatch(/f5efe0/i);
    expect(src).not.toMatch(/f4f7f7/);
  });

  it.each([
    ["reclutamiento-comercial", comercial],
    ["reclutamiento-tcae", tcae],
  ])("%s mantiene cards en blanco sobre el crema", (_slug, src) => {
    expect(src).toMatch(/bg-white/);
  });
});
