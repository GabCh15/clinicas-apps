import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

/**
 * `/gracias-2` es el cierre alternativo de Moratalaz cuando la persona indica
 * que ahora no puede invertir. Sólo se alcanza tras un POST correcto y conserva
 * la señal `lead_ok=1` y el guard anti duplicado del píxel.
 */
describe("KP Dental · gracias alternativo de Moratalaz", () => {
  const form = read("src/components/FormLeadKp.astro");
  const financing = read("src/pages/moratalaz-financiacion.astro");
  const route = read("src/pages/gracias-2.astro");
  const pixel = read("src/components/PixelManager.astro");

  it("redirige a /gracias-2 sólo tras el alta de quien ahora no puede invertir", () => {
    expect(form).not.toContain("KP_INCOMPLETE_STEP");
    expect(form).not.toContain("setTimeout");
    expect(financing).toContain('formaPago === "ahora-no"');
    expect(financing).toContain('"/gracias-2?lead_ok=1"');
    expect(financing).toContain('body.redirect ?? "/gracias?lead_ok=1"');
  });

  it("la ruta heredada sigue existiendo y reutiliza el gracias actual", () => {
    expect(route).toContain('import Gracias from "./gracias.astro"');
    expect(route).toContain('clinic !== "kp-dental"');
    expect(route).toContain('return new Response("Not found", { status: 404 })');
    expect(route).toContain('<Gracias clinicOverride="kp-dental" />');
  });

  it("trata /gracias-2?lead_ok=1 como conversión y conserva el guard anti duplicado", () => {
    expect(pixel).toContain('clean === "/gracias-2"');
    expect(pixel).toContain('getItem("lead_fired")');
    expect(pixel).toContain('get("lead_ok") === "1"');
  });
});
