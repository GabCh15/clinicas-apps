import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

describe("KP Dental /profesion", () => {
  const route = read("src/pages/profesion.astro");

  it("adapta la presentación a profesionales", () => {
    expect(route).toContain("Tu trabajo te pone delante de muchas personas");
    expect(route).toContain('text-[32.6px] font-normal');
    expect(route).toContain('<span class="block font-semibold">Tu sonrisa no debería ser una preocupación</span>');
    expect(route).toContain("En KP Dental Moratalaz queremos ayudarte a recuperar la confianza al sonreír y la tranquilidad al comer, con soluciones adaptadas a lo que necesitas");
    expect(route).not.toContain("— Dra. Clara Fernández");
    expect(route).toContain("Cl. de la Hacienda de Pavones, 89, Moratalaz, 28030 Madrid");
    expect(route).not.toContain("En la clínica KP Dental en Cl. de la Hacienda");
  });

  it("actualiza la trayectoria a 40 años", () => {
    expect(route).toContain("40 años cuidando de los vecinos de Moratalaz");
    expect(route).toContain("lo que significan estos 40 años");
    expect(route).not.toContain("38 años cuidando de los vecinos de Moratalaz");
    expect(route).toContain('/images/kp-dental/profesion-clinica.png');
    expect(route).not.toContain('/images/kp-dental/moratalaz-clinica.png');
  });

  it("no duplica ni modifica el slug de la sede", () => {
    expect(route).not.toContain('const slug = "profesion"');
    expect(route).toContain('const slug = "moratalaz"');
  });
});
