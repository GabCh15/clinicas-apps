import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const pixel = readFileSync(join(__dirname, "../src/components/PixelManager.astro"), "utf8");

describe("PixelManager user_lead (continuidad aprendizaje WP)", () => {
  it("dispara user_lead custom como única conversión en envío confirmado, una sola vez (rutas no-reclutamiento)", () => {
    // Ruta de disparo confirmado: mismo guard anti re-disparo que antes del Lead.
    // Alcance: las rutas de conversión vivas (/gracias y /gracias-2).
    expect(pixel).not.toMatch(/"track",\s*"Lead"/);
    expect(pixel).toMatch(/trackCustom.*user_lead/);
    expect(pixel).toMatch(/lead_fired/);
    expect(pixel).toMatch(/lead_ok/);
  });

});

describe("PixelManager: una sola emisión por vista", () => {
  it("deduplica por path+search para no mandar dos PageView por carga", () => {
    const src = readFileSync(join(__dirname, "../src/components/PixelManager.astro"), "utf8");
    // Guard de vista repetida (onPageLoad corre en arranque + astro:page-load).
    expect(src).toContain("var lastSeen = null;");
    expect(src).toMatch(/if \(lastSeen === key\) return;/);
    expect(src).toMatch(/var key = window\.location\.pathname \+ window\.location\.search;/);
  });
});

describe("Touron: píxel propio", () => {
  it("usa el píxel específico de Doctor Touron (no el GENERAL_TOURON viejo)", () => {
    const cfg = readFileSync(join(__dirname, "../src/config/clinic.ts"), "utf8");
    expect(cfg).toContain('"doctor-touron": "3725742400927534"');
    expect(cfg).not.toContain("1708331960706394");
  });
});
