import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

/**
 * `/gracias-2` era el cierre del temporizador de 5 s del antiguo formulario de
 * dos pasos de KP. Con el formulario de un solo paso (S20) NADIE redirige ya
 * ahí: se conserva la ruta sólo como destino heredado (un navegador con el JS
 * viejo en caché no debe caer en un 404) y el píxel sigue tratándola como
 * conversión, con el mismo guard anti duplicado.
 */
describe("KP Dental · gracias heredado del antiguo paso 1", () => {
  const form = read("src/components/FormLeadKp.astro");
  const route = read("src/pages/gracias-2.astro");
  const pixel = read("src/components/PixelManager.astro");

  it("el formulario ya no usa temporizador ni redirige a /gracias-2", () => {
    expect(form).not.toContain("KP_INCOMPLETE_STEP");
    expect(form).not.toContain("setTimeout");
    expect(form).not.toContain("/gracias-2");
    // El único cierre del alta es el redirect del backend.
    expect(form).toContain('window.location.href = body.redirect ?? "/gracias?lead_ok=1"');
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
