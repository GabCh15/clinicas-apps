/**
 * El correo de aviso: marca correcta, datos completos y nada que se pueda
 * inyectar. Un lead trae texto que escribe un desconocido, así que la prueba
 * que más importa aquí es la del escape.
 */
import { describe, expect, it } from "vitest";
import {
  BRAND,
  nombreClinica,
  renderLeadEmail,
  telHref,
  escaparHtml,
  legibleSlug,
} from "../functions/api/_lib/leadEmail";
import type { LeadRow } from "../functions/api/adapters/base";

const lead: LeadRow = {
  nombre: "Lucía Gil",
  telefono: "612345678",
  email: "lucia@example.com",
  consent: true,
  clinic: "barbara-lizaur",
  slug: "implantes",
  horario: "tarde",
  utms: { utm_campaign: "bl-implantes-nov2026" },
};

describe("correo de aviso de lead", () => {
  it("lleva la marca del panel: verde, lima y el logo servido", () => {
    const { html } = renderLeadEmail({ clinic: "barbara-lizaur", row: lead });
    expect(html).toContain(BRAND.verde);
    expect(html).toContain(BRAND.lima);
    expect(html).toContain("https://publiparadentistas.com/LOGO-PPD.png");
    expect(html).toContain("Bricolage Grotesque");
  });

  it("se ve con las imágenes bloqueadas: el logo tiene alt y los datos no son imagen", () => {
    const { html } = renderLeadEmail({ clinic: "barbara-lizaur", row: lead });
    expect(html).toContain('alt="Publiparadentistas"');
    expect(html).toContain("Lucía Gil");
    expect(html).toContain("612345678");
  });

  it("nombra la clínica con su razón comercial, no con el slug", () => {
    const { html } = renderLeadEmail({ clinic: "barbara-lizaur", row: lead });
    expect(html).toContain("Clínica Dental Bárbara Lizaur");
    expect(html).not.toContain("barbara-lizaur");
    expect(nombreClinica("kp-dental")).toBe("Clínica Dental KP");
  });

  it("da un solo botón: llamar al móvil del lead", () => {
    const { html } = renderLeadEmail({ clinic: "barbara-lizaur", row: lead });
    expect(html).toContain('href="tel:+34612345678"');
    expect(html).toContain("Llamar ahora");
    // Sin botón de WhatsApp: el aviso es para que alguien coja el teléfono.
    expect(html).not.toContain("wa.me");
    expect(html).not.toContain("WhatsApp");
  });

  it("incluye el horario y la campaña cuando el lead los trae", () => {
    const { html, text } = renderLeadEmail({ clinic: "barbara-lizaur", row: lead });
    expect(html).toContain("Tarde");
    expect(html).toContain("bl-implantes-nov2026");
    expect(text).toContain("Prefiere que le llamen: Tarde");
  });

  it("no inventa filas vacías: sin email ni horario no quedan huecos", () => {
    const sinExtras: LeadRow = { ...lead, email: undefined, horario: undefined, utms: {} };
    const { html } = renderLeadEmail({ clinic: "barbara-lizaur", row: sinExtras });
    expect(html).not.toContain(">Email<");
    expect(html).not.toContain("Prefiere que le llamen");
  });

  it("escapa lo que escribe el paciente: el correo no inyecta HTML", () => {
    const malicioso: LeadRow = {
      ...lead,
      nombre: '<script>alert("x")</script>',
      utms: { utm_campaign: '"><img src=x onerror=alert(1)>' },
    };
    const { html } = renderLeadEmail({ clinic: "barbara-lizaur", row: malicioso });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    // El texto puede aparecer escapado y es inofensivo: lo que no puede haber
    // es una etiqueta real.
    expect(html).not.toContain("<img src=x");
  });

  it("marca los leads de prueba en el CUERPO, no solo en el asunto", () => {
    const { html, text } = renderLeadEmail({ clinic: "barbara-lizaur", row: lead, esPrueba: true });
    expect(html).toContain("Lead de prueba");
    expect(text).toContain("LEAD DE PRUEBA");
  });

  it("el texto dice lo mismo que el HTML, sin etiquetas", () => {
    const { text } = renderLeadEmail({ clinic: "barbara-lizaur", row: lead });
    expect(text).toContain("NUEVO LEAD · Clínica Dental Bárbara Lizaur");
    expect(text).toContain("Móvil: 612345678");
    expect(text).not.toContain("<");
  });

  it("los enlaces toleran móviles con espacios, guiones o prefijo internacional", () => {
    expect(telHref("612 34 56 78")).toBe("tel:+34612345678");
    expect(telHref("+34 612-345-678")).toBe("tel:+34612345678");
    expect(telHref("0034612345678")).toBe("tel:+34612345678");
  });

  it("un slug raro no rompe el título ni se inventa un servicio", () => {
    expect(legibleSlug("vuelta-cole")).toBe("Vuelta cole");
    expect(legibleSlug(undefined)).toBe("Lead");
    expect(escaparHtml(null)).toBe("");
  });
});
