import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const pixel = readFileSync(join(__dirname, "../src/components/PixelManager.astro"), "utf8");

describe("PixelManager user_lead (continuidad aprendizaje WP)", () => {
  it("dispara user_lead custom junto al Lead en envío confirmado, una sola vez", () => {
    // Ruta de disparo confirmado: mismo guard anti re-disparo que el Lead.
    expect(pixel).toMatch(/"track", "Lead"/);
    expect(pixel).toMatch(/trackCustom.*user_lead/);
    expect(pixel).toMatch(/lead_fired/);
    expect(pixel).toMatch(/lead_ok/);
  });
});
