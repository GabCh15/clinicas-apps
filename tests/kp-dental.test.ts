/**
 * Alta de KP Dental: home, privacidad y rutas propias sin heredar landings.
 * Datos verificados en la política de privacidad de kpdental.es y en el píxel
 * y la hoja que entregó la clínica.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getClinicConfig, isSlugAllowed, rootPageCopyFor } from "../src/config/clinic";
import { PRIVACY_CONTROLLERS } from "../src/lib/privacy";

const repo = join(__dirname, "..");
const read = (p: string) => readFileSync(join(repo, p), "utf8");

describe("KP Dental", () => {
  it("declara el píxel que entregó la clínica", () => {
    expect(getClinicConfig("kp-dental").pixelId).toBe("1691749648376135");
  });

  it("no hereda las landings de otras clínicas", () => {
    for (const slug of ["implantes", "estetica", "alineadores", "carmona", "vuelta-cole"]) {
      expect(isSlugAllowed("kp-dental", slug)).toBe(false);
    }
    expect(isSlugAllowed("kp-dental", "moratalaz")).toBe(true);
    // El corte es sólo de KP: las demás conservan las suyas.
    expect(isSlugAllowed("goi", "implantes")).toBe(false);
    expect(isSlugAllowed("sanchez-arranz", "estetica")).toBe(true);
  });

  it("la home es la ficha neutral con su NAP verificado", () => {
    const home = rootPageCopyFor("kp-dental");
    expect(home.contact.map((line) => line.kind)).toEqual(["address", "email", "phone", "whatsapp"]);
    expect(home.contact.map((line) => line.value)).toEqual([
      "Avenida Asturias, 57, 28029 Madrid (España)",
      "info@kpdental.es",
      "913 86 37 35",
      "+34609528059",
    ]);
    // Sin vocabulario de tratamiento: la home no es una landing.
    const neutral = [home.description, home.intro].join(" ");
    for (const word of ["implante", "ortodoncia", "estética", "tratamiento", "valoración"]) {
      expect(neutral.toLowerCase()).not.toContain(word);
    }
  });

  it("usa una tarjeta de /gracias propia y no la de otra clínica", () => {
    const page = read("src/pages/gracias.astro");
    const generic = /const isGeneric = \[([^\]]+)\]/.exec(page)?.[1] ?? "";
    expect(generic).not.toContain('"kp-dental"');
    expect(page).toContain('const isKpDental = clinic === "kp-dental"');
    expect(page).toContain('data-testid="thanks-kp-dental"');
  });

  it("publica el responsable del tratamiento de su política de privacidad", () => {
    expect(PRIVACY_CONTROLLERS["kp-dental"]).toEqual({
      name: "CLINICA DENTAL KP SL",
      address: "Avenida Asturias, 57, 28029 Madrid (España)",
      email: "info@kpdental.es",
      phone: "913 86 37 35",
    });
  });
});
