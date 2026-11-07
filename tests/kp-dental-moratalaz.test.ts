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
    expect(page).toContain('consentMode: "notice" as const');
    expect(page).toContain("progressive: true");
    expect(page).toContain('submitLabel: "Quiero que me llaméis"');
    expect(page).toContain('instanceId="moratalaz-hero"');
    expect(page).toContain('instanceId="moratalaz-resultados"');
    expect(page).toContain('instanceId="moratalaz-opiniones"');
    expect(page).toContain('instanceId="moratalaz-sticky"');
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
    const titleIndex = page.indexOf("No queremos que sigas sufriendo por tu boca");
    expect(formIndex).toBeGreaterThan(-1);
    expect(titleIndex).toBeGreaterThan(formIndex);
    expect(page).not.toContain('sm:text-3xl">Ven a conocernos</h2>');
  });

  it("muestra la cita de la doctora y la dirección bajo el titular", () => {
    const titleIndex = page.indexOf("No queremos que sigas sufriendo por tu boca");
    const quoteIndex = page.indexOf("La pérdida dental puede condicionar tu día a día");
    const addressIndex = page.indexOf("Cl. de la Hacienda de Pavones, 89");
    expect(quoteIndex).toBeGreaterThan(titleIndex);
    expect(addressIndex).toBeGreaterThan(quoteIndex);
    expect(page).toContain("Dra. Clara Fernández");
  });

  it("coloca la historia de los 38 años antes de los casos", () => {
    const historyIndex = page.indexOf("38 años cuidando de los vecinos de Moratalaz");
    const casesIndex = page.indexOf('id="resultados-moratalaz"');
    expect(historyIndex).toBeGreaterThan(-1);
    expect(casesIndex).toBeGreaterThan(historyIndex);
    expect(page).toContain("Tres generaciones de una misma familia confiando en nosotros");
    expect(page).toContain('/images/kp-dental/moratalaz-clinica.png');
    expect(page).toContain('alt="Recepción de la clínica KP Dental en Moratalaz"');
  });

  it("reduce el padding móvil del bloque principal", () => {
    expect(page).toContain('px-5 py-[11px] sm:px-8 sm:py-12');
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

  it("permite guardar el primer paso sin horario y exige detalles en el segundo", () => {
    const first = validateLead({
      clinic: "kp-dental",
      slug: "moratalaz",
      step: 1,
      nombre: "Ana Pérez",
      telefono: "600111222",
      email: "ana@example.com",
      consent: true,
    });
    expect(first.ok).toBe(true);

    const missingDetails = validateLead({
      clinic: "kp-dental",
      slug: "moratalaz",
      step: 2,
      lead_id: "kp-test",
      nombre: "Ana Pérez",
      telefono: "600111222",
      email: "ana@example.com",
      consent: true,
    });
    expect(missingDetails).toEqual({ ok: false, error: "invalid_horario" });

    const complete = validateLead({
      clinic: "kp-dental",
      slug: "moratalaz",
      step: 2,
      lead_id: "kp-test",
      nombre: "Ana Pérez",
      telefono: "600111222",
      email: "ana@example.com",
      horario: "tarde",
      situacion: "Tengo dolor y molestias al masticar.",
      consent: true,
    });
    expect(complete.ok).toBe(true);
  });

  it("el paso 1 responde con lead_id y todavía no redirige", async () => {
    const adapter: LeadAdapter = {
      async persistLead() {
        return { id: "kp-moratalaz-test" };
      },
    };
    const response = await handleLeadRequest(
      {
        clinic: "kp-dental",
        slug: "moratalaz",
        step: 1,
        nombre: "Ana Pérez",
        telefono: "600111222",
        consent: true,
      },
      {},
      adapter,
    );
    expect(response).toEqual({ status: 200, json: { ok: true, lead_id: "kp-moratalaz-test" } });
  });
});
