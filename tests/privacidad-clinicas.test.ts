import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PRIVACY_CONTROLLERS } from "../src/lib/privacy";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

/** Every clinic whose controller data is verified on its own website. */
const CONTROLLER_CLINICS = [
  "barbara-lizaur",
  "dentalara",
  "doctor-touron",
  "fades",
  "goi",
  "kp-dental",
  "lahera-dental",
  "sanchez-arranz",
  "trinidad-fonolla",
] as const;

describe("privacidad por clínica: solo datos verificados, nada inventado", () => {
  it("el mapa solo trae clínicas con NAP verificado", () => {
    expect(Object.keys(PRIVACY_CONTROLLERS).sort()).toEqual([...CONTROLLER_CLINICS]);
  });

  it("conserva los responsables ya verificados sin cambios", () => {
    expect(PRIVACY_CONTROLLERS.dentalara).toMatchObject({
      name: "Clínica Dental Dentalara",
      address: "Calle Posse 32 Bajo, 15009 A Coruña (España)",
      email: "info@dentalara.com",
      phone: "+34 613 72 20 37",
    });
    expect(PRIVACY_CONTROLLERS["sanchez-arranz"]).toMatchObject({
      name: "Clínica Dental Sánchez Arranz",
      address: "C/ Progreso, 10 – Burgos 09002 (España)",
      email: "info@clinicasanchezarranz.com",
      phone: "947 200 375 / 683 26 50 08",
    });
    expect(PRIVACY_CONTROLLERS.goi).toMatchObject({
      name: "Clínica Dental Goi",
      address: "Calle Alamillo Alto 4 local 2, Ciudad Real (España)",
      phone: "+34 687 559 836",
    });
    // Goi no tiene email publicado: se omite, no se inventa.
    expect(PRIVACY_CONTROLLERS.goi.email).toBeUndefined();
  });

  it("carga el NAP verificado de KP Dental desde su política de privacidad", () => {
    expect(PRIVACY_CONTROLLERS["kp-dental"]).toEqual({
      name: "CLINICA DENTAL KP SL",
      address: "Avenida Asturias, 57, 28029 Madrid (España)",
      email: "info@kpdental.es",
      phone: "913 86 37 35",
    });
  });

  it("carga el NAP verificado de Fades sin teléfono", () => {
    expect(PRIVACY_CONTROLLERS.fades).toEqual({
      name: "Clínica Dental Fades",
      address: "C/ San Juan Grande 39, 41410 Carmona (Sevilla)",
      email: "fades@clinicafades.com",
    });
    // Decisión explícita: esta clínica no publica teléfono en la política.
    expect(PRIVACY_CONTROLLERS.fades.phone).toBeUndefined();
  });

  it("carga el NAP verificado de Doctor Tourón sin email", () => {
    expect(PRIVACY_CONTROLLERS["doctor-touron"]).toEqual({
      name: "Clínica Dental Doctor Tourón",
      address: "Avenida Juan Carlos I 27, 36600 Vilagarcía de Arousa (Pontevedra)",
      phone: "886 29 33 60",
    });
    expect(PRIVACY_CONTROLLERS["doctor-touron"].email).toBeUndefined();
  });

  it("carga el NAP verificado de Bárbara Lizaur", () => {
    expect(PRIVACY_CONTROLLERS["barbara-lizaur"]).toEqual({
      name: "Clínica Dental Bárbara Lizaur",
      address: "C. de los Hermanos García Noblejas, 194, Ciudad Lineal, 28037 Madrid",
      phone: "667 25 79 44",
      email: "recepcion@clinicadentalbarbaralizaur.com",
    });
  });

  it("carga el NAP verificado de Trinidad Fonollá sin dirección", () => {
    expect(PRIVACY_CONTROLLERS["trinidad-fonolla"]).toEqual({
      name: "Clínica Trinidad Fonollá",
      email: "info@clinicatrinidadfonolla.com",
      phone: "957 48 72 35",
    });
    // Decisión explícita: los registros de terceros dan dos direcciones
    // distintas, así que no se publica ninguna.
    expect(PRIVACY_CONTROLLERS["trinidad-fonolla"].address).toBeUndefined();
  });

  it("carga el NAP verificado de Laheradental", () => {
    // Laheradental (Carlet, Valencia): responsable, dirección, móvil/WhatsApp y
    // correo tal como los publica la clínica en su propia web.
    expect(PRIVACY_CONTROLLERS["lahera-dental"]).toEqual({
      name: "Clínica Laheradental",
      address: "Avgda. Bolero de Carlet, 1 · Piso 1, Pta 2 · 46240 Carlet (Valencia)",
      phone: "619 181 532",
      email: "laheradental@gmail.com",
    });
  });

  it("la página renderiza el responsable por CLINIC sin NAP hardcodeado", () => {
    const src = read("src/pages/privacidad.astro");
    expect(src).toContain("PRIVACY_CONTROLLERS[clinic]");
    expect(src).toContain("controllerName");
    // Sin NAP fijo en el markup: todo sale del mapa o se omite.
    expect(src).not.toContain("Calle Posse 32 Bajo, 15009 A Coruña (España)</li>");
    expect(src).not.toContain("C/ Progreso, 10");
    expect(src).not.toContain("mailto:info@dentalara.com");
    expect(src).not.toContain("fades@clinicafades.com");
    expect(src).not.toContain("C/ San Juan Grande");
    // Fallback honesto para clínicas sin datos verificados (por ejemplo template).
    expect(src).toContain("La clínica dental titular de este sitio web");
  });

  it("mantiene el fallback honesto para la clínica sin datos", () => {
    expect(PRIVACY_CONTROLLERS.template).toBeUndefined();
    const src = read("src/pages/privacidad.astro");
    expect(src).toContain(
      'controller?.name ?? "La clínica dental titular de este sitio web"',
    );
  });

  it("la página de pacientes sigue sin restos de empleo", () => {
    const src = read("src/pages/privacidad.astro");
    expect(src).not.toMatch(/candidatura/i);
    expect(src).not.toMatch(/TCAE/);
    expect(src).not.toMatch(/bolsa/i);
    expect(src).not.toMatch(/ofertas de empleo/i);
  });
});
