import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PRIVACY_CONTROLLERS } from "../src/lib/privacy";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

describe("privacidad por clínica: solo datos verificados, nada inventado", () => {
  it("el mapa solo trae clínicas con NAP publicado en el repo", () => {
    expect(Object.keys(PRIVACY_CONTROLLERS).sort()).toEqual(["dentalara", "goi", "sanchez-arranz"]);
    expect(PRIVACY_CONTROLLERS.dentalara).toMatchObject({
      name: "Clínica Dental Dentalara",
      address: "Calle Posse 32 Bajo, 15009 A Coruña (España)",
      email: "info@dentalara.com",
    });
    expect(PRIVACY_CONTROLLERS["sanchez-arranz"]).toMatchObject({
      name: "Clínica Dental Sánchez Arranz",
      address: "C/ Progreso, 10 – Burgos 09002 (España)",
      email: "info@clinicasanchezarranz.com",
    });
    expect(PRIVACY_CONTROLLERS.goi).toMatchObject({
      name: "Clínica Dental Goi",
      address: "Calle Alamillo Alto 4 local 2, Ciudad Real (España)",
    });
    // Goi no tiene email publicado: se omite, no se inventa.
    expect(PRIVACY_CONTROLLERS.goi.email).toBeUndefined();
  });

  it("la página renderiza el responsable por CLINIC sin NAP hardcodeado", () => {
    const src = read("src/pages/privacidad.astro");
    expect(src).toContain("PRIVACY_CONTROLLERS[clinic]");
    expect(src).toContain("controllerName");
    // Sin NAP fijo en el markup: todo sale del mapa o se omite.
    expect(src).not.toContain("Calle Posse 32 Bajo, 15009 A Coruña (España)</li>");
    expect(src).not.toContain("C/ Progreso, 10");
    expect(src).not.toContain("mailto:info@dentalara.com");
    // Fallback honesto para clínicas sin datos verificados.
    expect(src).toContain("La clínica dental titular de este sitio web");
  });

  it("la página de pacientes sigue sin restos de empleo", () => {
    const src = read("src/pages/privacidad.astro");
    expect(src).not.toMatch(/candidatura/i);
    expect(src).not.toMatch(/TCAE/);
    expect(src).not.toMatch(/bolsa/i);
    expect(src).not.toMatch(/ofertas de empleo/i);
  });
});
