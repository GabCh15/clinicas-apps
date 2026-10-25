import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const pixel = readFileSync(join(__dirname, "../src/components/PixelManager.astro"), "utf8");

describe("PixelManager user_lead (continuidad aprendizaje WP)", () => {
  it("dispara user_lead custom como única conversión en envío confirmado, una sola vez (rutas no-reclutamiento)", () => {
    // Ruta de disparo confirmado: mismo guard anti re-disparo que antes del Lead.
    // Alcance: rutas gracias y tkp-* (la ruta gracias-reclutamiento usa
    // SubmitApplication en vez de user_lead — ver test siguiente).
    expect(pixel).not.toMatch(/"track",\s*"Lead"/);
    expect(pixel).toMatch(/trackCustom.*user_lead/);
    expect(pixel).toMatch(/lead_fired/);
    expect(pixel).toMatch(/lead_ok/);
  });

  it("en ruta reclutamiento dispara SubmitApplication estándar EN VEZ DE user_lead (sin Lead estándar)", () => {
    // Sin Lead estándar en ninguna ruta, incluida reclutamiento.
    expect(pixel).not.toMatch(/"track",\s*"Lead"/);
    // Reclutamiento: evento estándar SubmitApplication.
    expect(pixel).toMatch(/"track",\s*"SubmitApplication"/);
    // Rama por path: gracias-reclutamiento decide entre SubmitApplication y user_lead.
    expect(pixel).toMatch(/gracias-reclutamiento/);
    // user_lead NO incondicional: debe vivir en la rama no-reclutamiento
    // (else o guarda negada), nunca junto a SubmitApplication en la misma rama.
    expect(pixel).toMatch(/else[\s\S]*trackCustom.*user_lead|trackCustom.*user_lead[\s\S]*else|!\s*isRecruit/i);
    expect(pixel).toMatch(/isRecruit/i);
    // Mecanismo lead_ok/lead_fired anti re-disparo intacto.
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
    expect(cfg).toContain('"doctor-touron": process.env.PIXEL_ID_DOCTOR_TOURON ?? "1708331960706394"');
    expect(cfg).not.toContain("3725742400927534");
  });
});
