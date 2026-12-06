import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { validateLead } from "../functions/api/_lib/validate";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

// Los casos que esta sede comparte con /av-asturias están parametrizados por
// sede en tests/kp-dental-av-asturias.test.ts; aquí sólo queda lo propio.
describe("KP Dental /moratalaz", () => {
  const page = read("src/pages/moratalaz.astro");

  it("muestra los datos de contacto de Moratalaz antes del pie", () => {
    expect(page).toContain('id="contacto-clinica-moratalaz"');
    expect(page).toContain('href="tel:+34914397791"');
    expect(page).toContain('href="mailto:info@kpdental.es"');
    expect(page).toContain('href="https://wa.me/34914397791?text=');
    expect(page).toContain('href="https://www.google.com/maps?cid=2452506559951540552"');
    expect(page.indexOf('id="contacto-clinica-moratalaz"')).toBeLessThan(page.indexOf('id="kp-site-footer"'));
  });

  it("activa sólo aquí las preguntas cerradas de financiación", () => {
    const form = read("src/components/FormLeadKp.astro");
    // El segundo paso vive en un componente compartido por las dos sedes;
    // la página sólo le pasa los datos de la suya.
    const financing =
      read("src/components/FinanciacionKp.astro") + read("src/pages/moratalaz-financiacion.astro");
    expect(page).toContain("financingQuestions: true");
    expect(form).toContain('financingPath = "/moratalaz-financiacion"');
    expect(form).toContain('form.dataset.financingPath ?? "/moratalaz-financiacion"');
    expect(page).not.toContain("financingPath:");
    expect(form).toContain('financingStorageKey = "kp_moratalaz_contact"');
    expect(form).toContain('sessionStorage.setItem(form.dataset.financingStorageKey ?? "kp_moratalaz_contact"');
    expect(financing).toContain("Queremos ayudarte a recuperar tus dientes");
    expect(form).not.toContain("kp-financing-eyebrow");
    expect(financing).toContain("Recuperar tus dientes puede ser una inversión importante.");
    expect(financing).toContain("Por eso disponemos de pagos fraccionados.");
    expect(financing).toContain("Para acceder necesitas tener una nómina o alguien que pueda avalarte (por ejemplo: un familiar o tu pareja).");
    expect(financing).toContain("¿Cómo quieres seguir?");
    expect(financing).toContain('class="-mb-3 pt-[18px] text-2xl font-black"');
    expect(financing).toContain("Marca la opción que mejor encaje contigo");
    expect(financing).toContain("Quiero recuperar mis dientes");
    expect(financing).toContain("Me quedo aquí");
    expect(financing).not.toContain("Por eso debes responder algunas preguntas");
    expect(financing).toContain("kp-finance-option kp-primary-choice");
    expect(financing).toContain("@keyframes kp-choice-pulse");
    expect(financing).toContain('name="objetivo"');
    expect(financing).toContain("¿Puedes invertir en esto ahora?");
    expect(financing).toContain("Sí, pero en pagos fraccionados");
    expect(financing).toContain("Igualmente vamos a hacer tu valoración");
    expect(financing).toContain('name="nomina"');
    expect(financing).toContain('name="forma_pago"');
    expect(financing).toContain('name="cuota_mensual"');
    for (const option of ["Menos de 150 €/mes", "Entre 150 y 400 €/mes", "Más de 400 €/mes"]) {
      expect(financing).toContain(option);
    }
    for (const step of ["1", "2", "3", "4"]) expect(financing).toContain(`data-flow-step="${step}"`);
    expect(financing).toContain('font-family: "Bricolage Grotesque", sans-serif !important');
    // Quien no puede invertir aterriza en la página sin píxel que decide el servidor.
    expect(financing).not.toContain('objetivo === "me-quedo" || formaPago === "ahora-no"');
    expect(financing).not.toContain('"/gracias-2?lead_ok=1"');
    expect(financing).toContain('sessionStorage.removeItem(STORAGE_KEY)');
  });

  it("monta las tres imágenes en fichas con sus historias", () => {
    expect(page.match(/moratalaz-caso-[123]\.png/g)).toHaveLength(3);
    expect(page).toMatch(/<img\b/);
    expect(page).not.toContain("Texto del caso pendiente");
    for (const name of ["Miguel", "Carmen", "José"]) expect(page).toContain(`name: "${name}"`);
    expect(page).toContain("Hoy ríe sin esconderse y ha vuelto a comer a gusto.");
    expect(page).toContain("Hoy vuelve a sentirse tranquila con su salud dental");
    expect(page).toContain("Hoy puede hablar, reírse y relacionarse");
    expect(page).toContain('strong class="font-bold text-[#294744]"');
    expect(page.indexOf("moratalaz-caso-3.png")).toBeLessThan(page.indexOf("moratalaz-caso-2.png"));
    expect(page).not.toContain('bg-[#eef2f0]');
    expect(page).not.toContain('min-h-[250px]');
    expect(page).toContain('"kp-case-crop-bottom-25": index === 1');
    expect(page).toContain("aspect-ratio: 1456 / 815");
  });

  it("el paso 2 exige la financiación cerrada", () => {
    const incompleto = validateLead({
      clinic: "kp-dental",
      slug: "moratalaz",
      nombre: "Ana Pérez",
      telefono: "600111222",
      consent: true,
      step: 2,
    });
    expect(incompleto.ok).toBe(false);
    if (incompleto.ok) return;
    expect(incompleto.error).toBe("invalid_forma_pago");

    // El paso 2 sí existe aquí, y exige la financiación cerrada: sin ella no
    // se completa la fila (se responde con el código del campo que falta).
    const sinFinanciacion = validateLead({
      clinic: "kp-dental",
      slug: "moratalaz",
      step: 2,
      nombre: "Ana Pérez",
      telefono: "600111222",
      consent: true,
    });
    expect(sinFinanciacion.ok).toBe(false);

    // Con las respuestas cerradas, el paso 2 se acepta y viaja a la fila.
    const completo = validateLead({
      clinic: "kp-dental",
      slug: "moratalaz",
      step: 2,
      nombre: "Ana Pérez",
      telefono: "600111222",
      consent: true,
      forma_pago: "mensualidades",
      nomina: "si",
      cuota_mensual: "150-400",
    });
    expect(completo.ok).toBe(true);
    if (!completo.ok) return;
    expect(completo.row.forma_pago).toBe("mensualidades");
    expect(completo.row.cuota_mensual).toBe("150-400");
  });
});
