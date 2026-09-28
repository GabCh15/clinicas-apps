import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const jornada = readFileSync(join(__dirname, "../src/pages/jornada-infantil.astro"), "utf8");
const tkp = readFileSync(join(__dirname, "../src/pages/tkp-implantes.astro"), "utf8");
const form = readFileSync(join(__dirname, "../src/components/FormLeadSanchez.astro"), "utf8");
const pixel = readFileSync(join(__dirname, "../src/components/PixelManager.astro"), "utf8");

describe("sanchez jornada visual fiel (contrato export WP)", () => {
  it("8 secciones en orden WP: topbar, hero #registro, strip navy, síntomas, cómo, ventana, FAQ, footer CTA", () => {
    const order = [
      'id="topbar"',
      'id="registro"',
      "¿Lo reconoces?",
      "¿Cómo funciona la jornada?",
      "La ventana de oportunidad",
      "Preguntas frecuentes",
      "Cuidar hoy es ahorrar mañana",
    ];
    let prev = -1;
    for (const needle of order) {
      const idx = jornada.indexOf(needle);
      expect(idx, needle).toBeGreaterThan(prev);
      prev = idx;
    }
  });

  it("copy/fecha fiel del export: eyebrow, H1 hero, respiración, strip, mayo 2025", () => {
    expect(jornada).toMatch(/Sonrisas que Crecen Felices/);
    expect(jornada).toMatch(/Una valoraci[oó]n completa para saber c[oó]mo est[aá] creciendo tu hijo/);
    expect(jornada).toMatch(/respira/);
    expect(jornada).toMatch(/detectar.*corregir/s);
    expect(jornada).toMatch(/5 a 13 a[ñn]os/);
    expect(jornada).toMatch(/Sin coste.*Sin compromiso/);
    expect(jornada).toMatch(/Mayo 2025/);
    expect(jornada).toMatch(/Plazas limitadas/);
    expect(jornada).toMatch(/Calle del Progreso 10/);
  });

  it("hero: eyebrow badge, subtítulo y H1 grande 'La forma en que tu hijo respira' (respira celeste)", () => {
    expect(jornada).toMatch(/JORNADA · SONRISAS QUE CRECEN FELICES/i);
    expect(jornada).toMatch(/Una valoraci[oó]n completa para saber c[oó]mo est[aá] creciendo tu hijo/);
    const h1 = jornada.match(/<h1[^>]*>([\s\S]*?)<\/h1>/);
    expect(h1, "H1 presente").not.toBeNull();
    expect(h1![1]).toMatch(/La forma en que tu hijo/);
    expect(h1![1]).toMatch(/respira/);
    expect(h1![1]).toMatch(/5e9fbe/i);
    // orden/jerarquía: eyebrow → subtítulo → H1
    const eyebrow = jornada.search(/JORNADA · SONRISAS QUE CRECEN FELICES/i);
    const subt = jornada.indexOf("Una valoraci");
    const h1idx = jornada.indexOf("<h1");
    expect(eyebrow).toBeGreaterThan(-1);
    expect(subt).toBeGreaterThan(eyebrow);
    expect(h1idx).toBeGreaterThan(subt);
  });

  it("form superior (f68): campos WP en orden hijo/nombre/teléfono/email + privacidad WP + botón amarillo", () => {
    expect(jornada).toMatch(/instanceId="f68"/);
    expect(jornada).toMatch(/variant="superior"/);
    expect(form).toMatch(/Nombre completo y edad de tu peque/);
    expect(form).toMatch(/Tu nombre/);
    expect(form).toMatch(/Tu tel[eé]fono/);
    expect(form).toMatch(/Tu email/);
    // orden visual superior: hijo antes que nombre antes que teléfono antes que email
    // (names en el fuente; los placeholders viajan por props con defaults jornada)
    const hijo = form.indexOf('name="hijo"');
    const nombre = form.indexOf('name="nombre"');
    const tel = form.indexOf('name="telefono"');
    const email = form.indexOf('name="email"');
    expect(hijo).toBeGreaterThan(-1);
    expect(nombre).toBeGreaterThan(hijo);
    expect(tel).toBeGreaterThan(nombre);
    expect(email).toBeGreaterThan(tel);
    expect(form).toMatch(/aceptas que podamos llamarte para agendar una valoraci[oó]n infantil/);
    expect(form).toMatch(/f5c800/);
    // mapeo backend intacto: mismos name (hijo/nombre/telefono/email) + consent + redirect TKP
    expect(form).toMatch(/name="hijo"/);
    expect(form).toMatch(/name="nombre"/);
    expect(form).toMatch(/name="telefono"/);
    expect(form).toMatch(/name="email"/);
    expect(form).toMatch(/name="consent"/);
    expect(form).toMatch(/\/tkp-implantes/);
  });

  it("form medio (f12): campos Tu nombre/teléfono/email + Nombre y edad de tu hijo, botón amarillo", () => {
    expect(jornada).toMatch(/instanceId="f12"/);
    expect(jornada).toMatch(/QUIERO QUE ME LLAMEN PARA LA JORNADA INFANTIL/);
    expect(form).toMatch(/Nombre y edad de tu hijo/);
  });

  it("doble form sanchez: f68 topbar + f12 hero, submits originales, ids únicos", () => {
    expect(jornada).toMatch(/instanceId="f68"/);
    expect(jornada).toMatch(/instanceId="f12"/);
    expect(jornada).toMatch(/QUIERO QUE ME LLAMEN"/);
    expect(jornada).toMatch(/QUIERO QUE ME LLAMEN PARA LA JORNADA INFANTIL/);
    expect(form).toMatch(/name="nombre"/);
    expect(form).toMatch(/name="telefono"/);
    expect(form).toMatch(/name="email"/);
    expect(form).toMatch(/name="hijo"/);
    expect(form).toMatch(/maxlength=.120/);
    expect(form).toMatch(/name="consent"/);
    expect(form).toMatch(/pol.tica de privacidad/);
    expect(form).toMatch(/\/tkp-implantes/);
    expect(form).toMatch(/instanceId/);
    expect(form).toMatch(/sanchezBound/);
  });

  it("síntomas: eyebrow + H2 separados, 6 cards con emoji WP y caja CTA con el cierre", () => {
    for (const s of [
      "Mala postura, espalda encorvada",
      "Ronquidos o boca abierta al dormir",
      "Cansancio aunque haya dormido",
      "Habla nasal",
      "concentrarse o rinde menos",
      "salir torcidos",
    ]) {
      expect(jornada).toContain(s);
    }
    // eyebrow separado del H2 (fiel export WP)
    const eyebrow = jornada.indexOf("¿Lo reconoces?");
    const h2 = jornada.indexOf("Hay síntomas que ves cada día");
    expect(eyebrow).toBeGreaterThan(-1);
    expect(h2).toBeGreaterThan(eyebrow);
    // emojis del export, no SVGs inventados
    for (const e of ["🦶", "😴", "🗣️", "📚", "🦷"]) {
      expect(jornada).toContain(e);
    }
    expect(jornada).not.toMatch(/\/img\/sanchez-arranz\/1f9b6\.svg/);
    // cierre dentro de la caja CTA degradada + CTA amarilla (sin caption suelto)
    expect(jornada).toMatch(/Parecen cosas sin relaci/);
    expect(jornada).toMatch(/c.mo respira/);
    expect(jornada).toMatch(/from-\[#1a4a5e\] to-\[#5e9fbe\]/);
    expect(jornada).toMatch(/Quiero agendar una visita para mi hijo/);
  });

  it("cómo funciona: eyebrow + párrafo + 3 pasos + caja celeste incluye (sin coste)", () => {
    // "Sin coste, sin esperas" es el eyebrow de esta sección, no un caption bajo síntomas
    const eyebrow = jornada.indexOf("Sin coste, sin esperas");
    const h2 = jornada.indexOf("¿Cómo funciona la jornada?");
    expect(eyebrow).toBeGreaterThan(-1);
    expect(h2).toBeGreaterThan(eyebrow);
    expect(jornada).toMatch(/Reserva tu plaza/);
    expect(jornada).toMatch(/Revisi[oó]n completa/);
    expect(jornada).toMatch(/Informe personalizado/);
    // caja celeste con tag + título + 4 items con emoji WP
    expect(jornada).toMatch(/bg-\[#8cc3d9\]/);
    expect(jornada).toMatch(/Incluye \(sin coste\):/);
    for (const inc of [
      "Valoración odontopediatra",
      "Análisis postural",
      "Análisis de marcha",
      "Radiografía",
    ]) {
      expect(jornada).toContain(inc);
    }
    for (const e of ["📏", "👣", "📷"]) {
      expect(jornada).toContain(e);
    }
  });

  it("ventana: eyebrow + H2 + stats del export (5–13, 0€, 5, 1 mes)", () => {
    const eyebrow = jornada.indexOf("La ventana de oportunidad");
    const h2 = jornada.indexOf("Lo que detectamos hoy");
    expect(eyebrow).toBeGreaterThan(-1);
    expect(h2).toBeGreaterThan(eyebrow);
    expect(jornada).toMatch(/5–13/);
    expect(jornada).toMatch(/0€/);
    expect(jornada).toMatch(/Quiero agendar una visita para mi hijo/);
  });

  it("FAQ single-open: 5 items con details name + fallback JS + aria-expanded", () => {
    expect(jornada).toMatch(/details name="faq-sanchez"/);
    for (const q of [
      "¿Realmente es completamente gratuito?",
      "¿Para qué edades es la jornada?",
      "¿Cuánto dura la visita?",
      "¿me obligarán a contratar un tratamiento?",
      "¿Dónde está la clínica?",
    ]) {
      expect(jornada).toContain(q);
    }
    expect(jornada).toMatch(/sin ning.n coste/);
    expect(jornada).toMatch(/45 y 60 minutos/);
    expect(jornada).toMatch(/Sin presiones/);
    expect(jornada).toMatch(/aria-expanded/);
  });

  it("WA flotante mobile-only al 34683265008 con link wa.me", () => {
    expect(jornada).toMatch(/wa\.me\/34683265008/);
    expect(jornada).toMatch(/md:hidden/);
    expect(jornada).toMatch(/25d366/i);
    expect(jornada).toMatch(/whatsapp-float/);
  });

  it("assets locales sanchez-arranz, lazy fuera del hero", () => {
    expect(jornada).toMatch(/\/img\/sanchez-arranz\//);
    expect(jornada).toMatch(/Noticia-Virginia-y-Olga-1\.png/);
    expect(jornada).not.toMatch(/lp\.clinicasanchezarranz\.com\/wp-content/);
    expect(jornada).toMatch(/loading="lazy"/);
  });

  it("mantiene noindex y PixelManager vía LandingLayout (sin banner de cookies)", () => {
    expect(jornada).toMatch(/LandingLayout/);
    expect(tkp).toMatch(/LandingLayout/);
    const layout = readFileSync(join(__dirname, "../src/layouts/LandingLayout.astro"), "utf8");
    expect(layout).toMatch(/noindex/);
    expect(layout).toMatch(/PixelManager/);
    expect(layout).not.toMatch(/ConsentBanner/);
  });
});

describe("sanchez tkp post-lead fiel (contrato export WP)", () => {
  it("navy + Fraunces, titular fiel, notice 3 intentos, CTA WA verde, NAP", () => {
    expect(tkp).toMatch(/Fraunces/);
    expect(tkp).toMatch(/1f516f/i);
    expect(tkp).toMatch(/Tu valoraci[oó]n a[^<]*n no ha sido reservada/);
    expect(tkp).toMatch(/no queda cerrada hasta que hablemos contigo/);
    expect(tkp).toMatch(/tres intentos de llamada/);
    expect(tkp).toMatch(/m.s gente esperando/);
    expect(tkp).toMatch(/Escribir por WhatsApp/);
    expect(tkp).toMatch(/wa\.me\/34683265008/);
    expect(tkp).toMatch(/25d366/i);
    expect(tkp).toMatch(/C\/ Progreso, 10/);
    expect(tkp).toMatch(/947 200 375/);
    expect(tkp).toMatch(/info@clinicasanchezarranz\.com/);
    expect(tkp).toMatch(/Te responderemos lo antes posible/);
  });

  it("TKP sin form: Lead 1x solo tras ok backend vía PixelManager + shouldFireLead", () => {
    expect(tkp).not.toMatch(/<form/);
    expect(tkp).not.toMatch(/name="telefono"/);
    expect(pixel).toMatch(/\/tkp-implantes/);
    expect(pixel).toMatch(/\/gracias/);
    expect(pixel).toMatch(/lead_ok/);
    expect(pixel).toMatch(/lead_fired/);
  });
});
