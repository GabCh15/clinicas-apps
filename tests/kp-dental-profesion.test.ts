import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

describe("KP Dental /profesion", () => {
  const route = read("src/pages/profesion.astro");
  const financingRoute = read("src/pages/profesiones-moratalaz.astro");
  const form = read("src/components/FormLeadKp.astro");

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

  it("envía únicamente esta landing a su copia del segundo paso", () => {
    expect(route).toContain('financingPath: "/profesiones-moratalaz"');
    expect(form).toContain('data-financing-path={financingQuestions ? financingPath : undefined}');
    expect(form).toContain('form.dataset.financingPath ?? "/moratalaz-financiacion"');
    expect(financingRoute).toContain('href="/profesion#contacto"');
    expect(financingRoute).toContain('window.location.replace("/profesion#contacto")');
    expect(financingRoute).toContain('id="kp-moratalaz-financing-form"');
    expect(financingRoute).toContain("Queremos ayudarte a recuperar la salud de tus dientes y la seguridad en tu sonrisa");
    expect(financingRoute).toContain("Recuperar tus dientes, según el estado de tu boca, puede ser una inversión importante");
  });

  it("cierra el segundo paso al elegir una de las dos opciones", () => {
    expect(financingRoute).toContain('input[name="objetivo"]');
    expect(financingRoute).toContain('objetivo === "recuperar" ? "/gracias?lead_ok=1" : "/gracias-2?lead_ok=1"');
    expect(financingRoute).toContain('const formaPago = objetivo === "recuperar" ? "pago-unico" : "ahora-no"');
    expect(financingRoute).not.toContain("¿Puedes invertir en esto ahora?");
    expect(financingRoute).not.toContain("¿Tienes nómina o alguien que pueda avalarte?");
    expect(financingRoute).not.toContain("¿Qué mensualidad podrías asumir?");
  });
});
