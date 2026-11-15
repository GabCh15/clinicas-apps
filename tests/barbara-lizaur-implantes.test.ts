import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getClinicConfig } from "../src/config/clinic";
import { validateLead } from "../functions/api/_lib/validate";

const page = readFileSync("src/clinics/barbara-lizaur/implantes.astro", "utf8");
const form = readFileSync("src/components/FormLeadKp.astro", "utf8");
const thanks = readFileSync("src/pages/gracias.astro", "utf8");

describe("Bárbara Lizaur /implantes", () => {
  it("replica la estructura de la landing de KP con identidad propia", () => {
    expect(page).toContain('const clinic = "barbara-lizaur"');
    expect(page).toContain('const slug = "implantes"');
    expect(page).toContain("Clínica Dental en Ciudad Lineal");
    expect(page).toContain('instanceId="barbara-lizaur-hero"');
    expect(page).toContain("emptySubmitWhatsapp={clinicLocations[0].whatsapp}");
    expect(page).toContain('instanceId="barbara-lizaur-resultados"');
    expect(page).toContain('instanceId="barbara-lizaur-conocernos"');
    expect(page).toContain('instanceId="barbara-lizaur-sticky"');
    expect(page).not.toContain("Primera valoración");
    expect(page).not.toContain("Cuéntanos qué te preocupa");
    expect(page).toContain('px-[28px] py-[22px] sm:px-16 sm:py-10');
    expect(page).toContain("margin-right: 15px !important");
    expect(page).toContain("margin-left: 15px !important");
    expect(page).toContain("family=Poppins:wght@400;500;600;700;800");
    expect(page).toContain('font-family: "Poppins", sans-serif !important');
    expect(page.indexOf('id="historia-barbara-lizaur"')).toBeLessThan(
      page.indexOf("No queremos que sigas sufriendo por tu boca"),
    );
  });

  it("publica los datos de contacto indicados", () => {
    expect(page).toContain('phoneHref: "+34667257944"');
    expect(page).toContain('phoneLabel: "667 25 79 44"');
    expect(page).toContain("https://wa.me/34667257944");
    expect(page).toContain("?text=hola%2C%20os%20he%20visto%20en%20un%20video");
    expect(page).toContain("C. de los Hermanos García Noblejas, 194");
    expect(page).toContain("Ciudad Lineal, 28037 Madrid");
    expect(page).toContain("San Blas · Las Rosas · Canillejas · Pueblo Nuevo · Moratalaz");
    expect(page).toContain("#00a3ff1c");
    expect(page).toContain("#187b8c");
    expect(page).toContain("recepcion@clinicadentalbarbaralizaur.com");
    expect(page).toContain("Lunes a viernes de 10:00 a 14:00 y de 16:00 a 20:00");
    expect(page).toContain("0x7cf409ea16c15299");
    expect(page).toContain("20 años acompañando a nuestros pacientes");
    expect(page).toContain("nuestros pacientes en Moratalaz y el barrio de Las Rosas");
    expect(page).not.toContain("Un trato cercano y un plan adaptado");
    expect(page).toContain("4S3A9527-scaled.jpg");
    expect(page).toContain("bl-story-photo");
    expect(page).toContain("— Dra. Bárbara Lizaur");
    expect(page).toContain('background: #050505 !important');
    expect(page).toContain("bl-benefit-grid");
    expect(page).toContain("bl-process-grid");
    expect(page).toContain("bl-concerns-grid");
    expect(page).toContain("bl-concern-image aspect-[16/10]");
    expect(page).toContain("/images/barbara-lizaur/dientes-desgastados.png");
    expect(page).toContain("/images/barbara-lizaur/dientes-delanteros-ausentes.png");
    expect(page).toContain("/images/barbara-lizaur/dientes-que-se-mueven.png");
    expect(page).toContain("/images/barbara-lizaur/raiz-visible.png");
    expect(page.indexOf('label: "Dientes que se mueven"')).toBeLessThan(
      page.indexOf('label: "Dientes desgastados"'),
    );
    expect(page.indexOf('label: "Dientes desgastados"')).toBeLessThan(
      page.indexOf('label: "Dientes delanteros ausentes"'),
    );
    expect(page).toContain("background: #eef9ff !important");
    expect(page).toContain("background: #ffdd57 !important");
    expect(page).toContain("border-radius: 5px !important");
    expect(page).toContain("border-radius: 999px !important");
    expect(page).toContain("bl-dark-form");
    expect(page).toContain("text-sm sm:break-normal sm:text-base");
    expect(page).toContain("https://clinicadentalbarbaralizaur.com/aviso-legal/");
    expect(page).toContain("https://clinicadentalbarbaralizaur.com/politica-de-cookies/");
    expect(page).toContain("https://clinicadentalbarbaralizaur.com/politica-de-privacidad/");
    expect(getClinicConfig("barbara-lizaur").whatsapp).toBe("34667257944");
  });

  it("no atribuye a Bárbara Lizaur testimonios ni datos propios de KP", () => {
    for (const foreign of [
      "38 años",
      "Dra. Clara Fernández",
      "Avenida de Asturias, 57",
      "Moratalaz, 28030",
      "info@kpdental.es",
      "Nakalia",
      "José Ramón V.",
    ]) {
      expect(page).not.toContain(foreign);
    }
  });

  it("acepta el formulario de un paso sin inventar un horario", () => {
    const result = validateLead({
      clinic: "barbara-lizaur",
      slug: "implantes",
      nombre: "Ana Pérez",
      telefono: "667 25 79 44",
      email: "ana@example.com",
      consent: true,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.row.horario).toBeUndefined();
      expect(result.row.slug).toBe("implantes");
    }
  });

  it("abre WhatsApp desde el primer botón sólo si los tres campos están vacíos", () => {
    expect(form).toContain("data-empty-submit-whatsapp={emptySubmitWhatsapp}");
    expect(form).toContain('const allContactFieldsEmpty = ["nombre", "telefono", "email"].every');
    expect(form).toContain("if (emptySubmitWhatsapp && allContactFieldsEmpty)");
    expect(form).toContain("window.location.href = emptySubmitWhatsapp");
  });

  it("cierra la landing con seis reseñas reales y nombres anonimizados", () => {
    expect(page).toContain("La tranquilidad también forma parte del tratamiento");
    expect(page).toContain("bl-patient-stories");
    expect(page.indexOf("bl-patient-stories")).toBeLessThan(page.indexOf('id="kp-site-footer"'));
    for (const name of ["Erika O.", "Daniel P.", "Vero", "Eva A.", "Andrés P.", "Arantza A."]) {
      expect(page).toContain(`name: "${name}"`);
    }
    for (const fullName of ["Erika Oñate", "daniel perez", "Eva Alcázar", "Andrés Parras Atienza", "Arantza Ajuria"]) {
      expect(page).not.toContain(fullName);
    }
    expect(page).not.toContain("Ver reseña en Google");
    expect(page).not.toContain("maps.app.goo.gl");
    expect(page).toContain('<blockquote class="mt-4 text-[0.98rem] leading-relaxed text-white sm:text-base">');
    expect(page).toContain(':global(.barbara-lizaur-implantes .bl-patient-stories blockquote)');
  });

  it("muestra un gracias propio con el diseño base de KP y los datos de Bárbara Lizaur", () => {
    expect(thanks).toContain('const isBarbaraLizaur = clinic === "barbara-lizaur"');
    expect(thanks).toContain('data-testid="thanks-barbara-lizaur"');
    expect(thanks).toContain("WA_LINK_BARBARA_LIZAUR");
    expect(thanks).toContain('encodeURIComponent("hola, os he visto en un video")');
    expect(thanks).toContain("34667257944");
    expect(thanks).toContain("C. de los Hermanos García Noblejas, 194");
    expect(thanks).toContain("recepcion@clinicadentalbarbaralizaur.com");
    expect(thanks).toContain("de 10:00 a 14:00 y de 16:00 a 20:00");
    expect(thanks).not.toContain('["fades", "doctor-touron", "barbara-lizaur"');
  });
});
