import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const page = readFileSync(join(__dirname, "../src/clinics/goi/implantes.astro"), "utf8");
const form = readFileSync(join(__dirname, "../src/components/FormLead.astro"), "utf8");

describe("implantes visual fiel (contrato WP)", () => {
  it("hero amarillo con eyebrow navy, subtítulo y formulario primero", () => {
    expect(page).toMatch(/Vecino de Ciudad Real/);
    expect(page).toMatch(/ffde59/i); // amarillo original
    expect(page).toMatch(/D[eé]janos tus datos y dinos en qu[eé] horario prefieres que te llamemos/);
    // el formulario aparece antes que el titular de historia
    expect(page.indexOf("<FormLead")).toBeLessThan(page.indexOf("CIUDAD REAL SIN PERSONAS"));
  });

  it("formulario: placeholders originales + submit QUIERO VISITAROS + nota 3 intentos", () => {
    expect(form).toMatch(/Nombre completo/);
    expect(form).toMatch(/A qu[eé] n[uú]mero te llamamos/);
    expect(form).toMatch(/Correo electr[oó]nico/);
    expect(form).toMatch(/Ma[ñn]ana/);
    expect(form).toMatch(/Mediod[íi]a/);
    expect(form).toMatch(/Tarde/);
    expect(form).toMatch(/Revisi[óo]n Gratuita/);
    expect(form).toMatch(/QUIERO VISITAROS/);
    expect(page).toMatch(/3 intentos/);
  });

  it("formulario conserva lógica lead-critical (ids, names, script)", () => {
    for (const needle of [
      'id="lead-form"',
      'name="nombre"',
      'name="telefono"',
      'name="email"',
      'name="horario"',
      'name="consent"',
      'id="lead-error"',
      'buildLeadPayload',
      "/api/lead",
      'type="submit"',
    ]) {
      expect(form).toContain(needle);
    }
  });

  it("secciones azul claro con titulares navy y CTAs amarillas a #formulario", () => {
    expect(page).toMatch(/eaf7ff/i);
    expect(page).toMatch(/1f516f/i);
    expect(page).toMatch(/CIUDAD REAL SIN PERSONAS SUFRIENDO POR SU BOCA/);
    expect(page).toMatch(/11 a[ñn]os/);
    expect(page).toMatch(/miedo/);
    expect(page).toMatch(/falta de tiempo/);
    expect(page).toMatch(/demasiado complicada/);
    expect(page).toMatch(/malas experiencias/);
    expect(page).toMatch(/QUIERO QUE ME LLAMEN/);
    expect(page).toMatch(/#formulario/);
  });

  it("bloque molestias + foto equipo + bloque perder-diente con lista de comidas", () => {
    expect(page).toMatch(/HAY PERSONAS QUE HOY CARGAN UN GRAN PROBLEMA/);
    expect(page).toMatch(/Masticar siempre/);
    expect(page).toMatch(/equipo-goi\.png/);
    expect(page).toMatch(/PERDER UN DIENTE/);
    for (const food of [
      "Pan",
      "Tostadas",
      "Chulet",
      "Manzanas",
      "Peras",
      "Pipas",
      "Croquetas",
      "Churros",
      "Zanahorias",
      "Patatas fritas",
      "Boquerones",
    ]) {
      expect(page).toContain(food);
    }
    expect(page).toMatch(/clinica-fachada\.png/);
  });

  it("WhatsApp flotante verde abajo-izquierda con link wa.me", () => {
    expect(page).toMatch(/wa\.me|api\.whatsapp\.com/);
    expect(page).toMatch(/25d366/i);
  });

  it("gracias: card blanca sobre fondo navy con titular, aviso 3 intentos y CTA WhatsApp", () => {
    const thanks = readFileSync(join(__dirname, "../src/pages/gracias.astro"), "utf8");
    expect(thanks).toMatch(/LandingLayout/);
    expect(thanks).toMatch(/PixelManager|pixelId/);
    // fondo navy petróleo full-viewport + card blanca rounded
    expect(thanks).toMatch(/1f516f/i);
    expect(thanks).toMatch(/thanks-card/);
    expect(thanks).toMatch(/bg-white/);
    expect(thanks).toMatch(/max-w-\[760px\]/);
    // copy fiel del export WP
    expect(thanks).toMatch(/Clínica Dental Goi · Ciudad Real/);
    expect(thanks).toMatch(/HEMOS/);
    expect(thanks).toMatch(/RECIBIDO TU/);
    expect(thanks).toMatch(/SOLICITUD/);
    expect(thanks).toMatch(/tres intentos de llamada/);
    expect(thanks).toMatch(/CONFIRMAR POR WHATSAPP/i);
    // CTA amarilla al mismo número de la landing (34687559836)
    expect(thanks).toMatch(/wa\.me\/34687559836/);
    expect(thanks).toMatch(/ffde59/i);
    expect(thanks).toMatch(/Calle Alamillo Alto 4 local 2/);
  });

  it("gracias usa bleed + bodyClass aditivo sin tocar noindex/consent/pixel del layout", () => {
    const thanks = readFileSync(join(__dirname, "../src/pages/gracias.astro"), "utf8");
    expect(thanks).toMatch(/bleed/);
    expect(thanks).toMatch(/bodyClass/);
    const layout = readFileSync(join(__dirname, "../src/layouts/LandingLayout.astro"), "utf8");
    expect(layout).toMatch(/noindex/);
    expect(layout).toMatch(/PixelManager/);
    expect(layout).not.toMatch(/ConsentBanner/);
    expect(layout).toMatch(/bodyClass\?: string/);
    expect(layout).toMatch(/bleed\?: boolean/);
  });

  it("mantiene noindex y PixelManager vía LandingLayout (sin banner de cookies)", () => {
    expect(page).toMatch(/LandingLayout/);
    const layout = readFileSync(join(__dirname, "../src/layouts/LandingLayout.astro"), "utf8");
    expect(layout).toMatch(/noindex/);
    expect(layout).toMatch(/PixelManager/);
    expect(layout).not.toMatch(/ConsentBanner/);
  });
});
