import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const pixel = readFileSync(join(__dirname, "../src/components/PixelManager.astro"), "utf8");

describe("PixelManager user_lead (continuidad aprendizaje WP)", () => {
  it("dispara user_lead custom junto al Lead en envío confirmado, una sola vez (rutas no-reclutamiento)", () => {
    // Ruta de disparo confirmado: mismo guard anti re-disparo que el Lead.
    // Alcance: rutas gracias y tkp-* (la ruta gracias-reclutamiento usa
    // SubmitApplication en vez de user_lead — ver test siguiente).
    expect(pixel).toMatch(/"track", "Lead"/);
    expect(pixel).toMatch(/trackCustom.*user_lead/);
    expect(pixel).toMatch(/lead_fired/);
    expect(pixel).toMatch(/lead_ok/);
  });

  it("en ruta reclutamiento dispara SubmitApplication estándar EN VEZ DE user_lead (Lead intacto)", () => {
    // Lead estándar intacto en todas las rutas incluida reclutamiento.
    expect(pixel).toMatch(/"track", "Lead"/);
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
