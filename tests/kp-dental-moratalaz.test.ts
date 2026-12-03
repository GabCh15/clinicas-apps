import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isSlugAllowed } from "../src/config/clinic";
import { validateLead } from "../functions/api/_lib/validate";
import { handleLeadRequest } from "../functions/api/lead";
import type { LeadAdapter } from "../functions/api/adapters/base";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

describe("KP Dental /moratalaz", () => {
  const page = read("src/pages/moratalaz.astro");

  it("enumera problemas dentales frecuentes en la marquesina inicial", () => {
    expect(page).toContain(
      'const marqueeItems = ["Dientes desgastados", "Dientes delanteros ausentes", "Dientes que se mueven", "Dientes con la raíz visible"]',
    );
  });

  it("muestra los datos de contacto de Moratalaz antes del pie", () => {
    expect(page).toContain('id="contacto-clinica-moratalaz"');
    expect(page).toContain('href="tel:+34914397791"');
    expect(page).toContain('href="mailto:info@kpdental.es"');
    expect(page).toContain('href="https://wa.me/34914397791?text=');
    expect(page).toContain('href="https://www.google.com/maps?cid=2452506559951540552"');
    expect(page.indexOf('id="contacto-clinica-moratalaz"')).toBeLessThan(page.indexOf('id="kp-site-footer"'));
  });

  it("sólo existe en el despliegue de KP Dental", () => {
    expect(isSlugAllowed("kp-dental", "moratalaz")).toBe(true);
    expect(isSlugAllowed("goi", "moratalaz")).toBe(false);
    expect(page).toContain('const slug = "moratalaz"');
    expect(page).toContain('return new Response("Not found", { status: 404 })');
  });

  it("envía los formularios con el slug de la campaña", () => {
    expect(page).toContain("slug,");
    expect(page).toContain('submitLabel: "Enviar"');
    expect(page).toContain('submitIcon: "send" as const');
    expect(page).toContain('namePlaceholder: "TU NOMBRE"');
    expect(page).toContain('phonePlaceholder: "TELÉFONO"');
    expect(page).toContain('emailPlaceholder: "EMAIL (opcional)"');
    expect(page).toContain("financingQuestions: true");
    expect(page).toContain('instanceId="moratalaz-hero"');
    expect(page).toContain('instanceId="moratalaz-resultados"');
    expect(page).toContain('instanceId="moratalaz-opiniones"');
    expect(page).toContain('instanceId="moratalaz-sticky"');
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

  it("publica las reseñas resumidas con nombres abreviados y sin enlaces ni etiqueta de fuente", () => {
    for (const author of ["Nakalia", "Lourdes S.", "Mariana C.", "José Ramón V.", "Paloma R.", "Jorge A."]) {
      expect(page).toContain(`author: "${author}"`);
    }
    expect(page).toContain("★★★★★");
    expect(page).not.toContain("Reseña de Google");
    expect(page).not.toContain("review.href");
    expect(page).not.toContain("maps.app.goo.gl");
    expect(page).not.toContain("share.google");
    for (const surname of ["Sánchez Redondo", "Cuibus", "Vicente Dolera", "Rodríguez Panizo", "Ariznavarreta"]) {
      expect(page).not.toContain(surname);
    }
  });

  it("incluye privacidad, cookies y aviso legal en el footer", () => {
    expect(page).toContain('href="/privacidad"');
    expect(page).toContain('href="https://kpdental.es/politica-de-cookies/"');
    expect(page).toContain('href="https://kpdental.es/aviso-legal/"');
  });

  it("coloca el nuevo titular debajo del formulario y elimina su encabezado", () => {
    const formIndex = page.indexOf('instanceId="moratalaz-hero"');
    const clinicLabelIndex = page.indexOf("KP Dental · Moratalaz");
    const titleIndex = page.indexOf("No queremos que sigas sufriendo por tu boca");
    expect(formIndex).toBeGreaterThan(-1);
    expect(clinicLabelIndex).toBeGreaterThan(formIndex);
    expect(titleIndex).toBeGreaterThan(formIndex);
    expect(page).not.toContain('sm:text-3xl">Ven a conocernos</h2>');
  });

  it("convierte el formulario superior en una sección oscura a ancho completo", () => {
    expect(page).toContain('id="contacto" class="kp-form-card kp-hero-form-card min-w-0 border-y border-[#404090]');
    expect(page).not.toContain('kp-hero-form-card mx-auto min-w-0 max-w-[760px] rounded-[30px]');
  });

  it("separa el contenido de presentación y deja la marquesina a ancho completo", () => {
    expect(page).toContain('<main class="relative bg-white">');
    expect(page).toContain('max-w-[860px] px-5 pb-8 pt-8');
    expect(page).toContain('class="kp-marquee w-full overflow-hidden');
  });

  it("muestra la cita de la doctora y la dirección bajo el titular", () => {
    const titleIndex = page.indexOf("No queremos que sigas sufriendo por tu boca");
    const quoteIndex = page.indexOf("La pérdida dental puede condicionar tu día a día");
    const addressIndex = page.indexOf("Cl. de la Hacienda de Pavones, 89");
    expect(quoteIndex).toBeGreaterThan(titleIndex);
    expect(addressIndex).toBeGreaterThan(quoteIndex);
    expect(page).toContain("Dra. Clara Fernández");
  });

  it("coloca la historia de los 40 años antes de los casos", () => {
    const historyIndex = page.indexOf("40 años cuidando de los vecinos de Moratalaz");
    const casesIndex = page.indexOf('id="resultados-moratalaz"');
    expect(historyIndex).toBeGreaterThan(-1);
    expect(casesIndex).toBeGreaterThan(historyIndex);
    expect(page).toContain("Tres generaciones de una misma familia confiando en nosotros");
    expect(page).toContain("lo que significan estos 40 años");
    expect(page).toContain('/images/kp-dental/moratalaz-clinica.png');
    expect(page).toContain('alt="Recepción de la clínica KP Dental en Moratalaz"');
  });

  it("quita el padding del main y lo conserva dentro del contenedor", () => {
    expect(page).toContain('<main class="relative bg-white">');
    expect(page).toContain('max-w-[860px] px-5 pb-8 pt-8');
    expect(page).toContain('mb-[30px] mt-5');
    expect(page).toContain('sm:mb-0');
  });

  it("presenta los resultados con el nuevo mensaje", () => {
    expect(page).not.toContain("Espacio para resultados");
    expect(page).not.toContain("Casos de la clínica");
    expect(page).toContain("Nos sentimos orgullosos de los resultados");
    expect(page).toContain("Pero nos gusta mucho más lo que significan para quienes los viven");
    expect(page).toContain("Todos ellos hoy pueden comer a gusto");
    expect(page).toContain("Y todo empezó con una visita");
    expect(page).toContain('text-2xl font-bold leading-tight text-[#063c3b]');
  });

  it("muestra un CTA fijo tras hacer scroll y abre el formulario desde abajo", () => {
    expect(page).toContain('id="kp-sticky-cta-button"');
    expect(page).toContain("Quiero visitaros");
    expect(page).toContain('id="kp-lead-drawer"');
    expect(page).toContain("window.scrollY > 12");
    expect(page).toContain("drawer.showModal()");
    expect(page).toContain("drawer.close()");
    expect(page).toContain("@keyframes kp-drawer-up");
    expect(page).toContain("width: min(300px, calc(100% - 2rem))");
    expect(page).toContain("height: 59px");
    expect(page).toContain("padding: 0.9rem 10px");
    expect(page).toContain(".kp-sticky-cta button::after");
    expect(page).toContain("animation: kp-pulse 1.9s ease-in-out infinite");
    expect(page).toContain("animation: kp-shine 2.6s ease-in-out infinite");
    expect(page).toContain('id="kp-site-footer"');
    expect(page).toContain("siteFooter.getBoundingClientRect().top");
    expect(page).toContain('--kp-footer-overlap');
  });

  it("explica en cuatro pasos qué sucede después de dejar los datos", () => {
    const processIndex = page.indexOf("¿Y qué pasa después de dejar tus datos?");
    const reviewsIndex = page.indexOf('id="opiniones-moratalaz"');
    expect(processIndex).toBeGreaterThan(-1);
    expect(reviewsIndex).toBeGreaterThan(processIndex);
    for (const text of [
      "Pues que nos vamos a conocer. Pero primero, te llamamos.",
      "Cuando vengas a la clínica, te estaremos esperando.",
      "Ella revisará los resultados y te escuchará.",
      "Y después, ¿qué?",
      "Nosotros te orientamos. Tú decides.",
    ]) expect(page).toContain(text);
    expect(page.match(/<svg viewBox="0 0 24 24"/g)).toHaveLength(4);
    expect(page).toContain('divide-y divide-[#cfddda] border-y border-[#cfddda]');
    expect(page).not.toContain('rounded-[26px] border border-[#cfddda]');
  });

  it("el paso 1 acepta el contacto sin horario ni situación; el paso 2 exige la financiación", () => {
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
  });

  it("acepta el alta sin horario ni situación", () => {
    const alta = validateLead({
      clinic: "kp-dental",
      slug: "moratalaz",
      nombre: "Ana Pérez",
      telefono: "600111222",
      email: "ana@example.com",
      consent: true,
    });
    expect(alta.ok).toBe(true);
    if (!alta.ok) return;
    expect(alta.row.horario).toBeUndefined();
    expect(alta.row.situacion).toBeUndefined();

    // El paso 2 sí existe ahora, y exige la financiación cerrada: sin ella no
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

  it("el alta responde con el redirect de gracias y avisa en la misma petición", async () => {
    const adapter: LeadAdapter = {
      async persistLead() {
        return undefined;
      },
    };
    const brevo: string[] = [];
    const fetchFn = (async (url: string) => {
      if (String(url).includes("api.brevo.com")) brevo.push(String(url));
      return new Response(null, { status: 201 });
    }) as unknown as typeof fetch;

    const response = await handleLeadRequest(
      {
        clinic: "kp-dental",
        slug: "moratalaz",
        nombre: "Ana Pérez",
        telefono: "600111222",
        consent: true,
      },
      { BREVO_API_KEY: "brevo-test" } as never,
      adapter,
      { fetchFn },
    );
    expect(response).toEqual({ status: 200, json: { ok: true, redirect: "/gracias?lead_ok=1" } });
    expect(brevo).toHaveLength(1);
  });
});
