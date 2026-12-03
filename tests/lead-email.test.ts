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
  it("lleva la marca del panel: verde, lima y el rojo del wordmark", () => {
    const { html } = renderLeadEmail({ clinic: "barbara-lizaur", row: lead });
    expect(html).toContain(BRAND.verde);
    expect(html).toContain(BRAND.lima);
    expect(html).toContain(BRAND.rojo);
    expect(html).toContain("Bricolage Grotesque");
  });

  it("la marca es texto, no imagen: no hay que pulsar «mostrar imágenes»", () => {
    const { html } = renderLeadEmail({ clinic: "barbara-lizaur", row: lead });
    // Ninguna etiqueta img: los clientes bloquean imágenes remotas por defecto
    // y ademas no soportan SVG, asi que la marca se escribe.
    expect(html).not.toContain("<img");
    expect(html).toContain("para Dentistas");
  });

  it("ocupa el ancho completo: sin tarjeta flotante ni margenes laterales", () => {
    const { html } = renderLeadEmail({ clinic: "barbara-lizaur", row: lead });
    expect(html).not.toContain("border-radius:16px");
    expect(html).toContain('style="width:100%;max-width:600px');
  });

  it("los datos del lead son texto seleccionable, no imagen", () => {
    const { html } = renderLeadEmail({ clinic: "barbara-lizaur", row: lead });
    expect(html).toContain("Lucía Gil");
    expect(html).toContain("612345678");
  });

  it("nombra la clínica con su razón comercial, no con el slug", () => {
    const { html } = renderLeadEmail({ clinic: "barbara-lizaur", row: lead });
    expect(html).toContain("Clínica Dental Bárbara Lizaur");
    expect(html).not.toContain("barbara-lizaur");
    expect(nombreClinica("kp-dental")).toBe("Clínica Dental KP");
  });

  it("da un solo botón, pegado al nombre, para llamar al móvil del lead", () => {
    const { html } = renderLeadEmail({ clinic: "barbara-lizaur", row: lead });
    const posNombre = html.indexOf("Lucía Gil");
    const posBoton = html.indexOf("Llamar ahora");
    const posDatos = html.indexOf("Móvil");
    // El botón va después del nombre y antes de la tabla de datos.
    expect(posNombre).toBeGreaterThan(-1);
    expect(posBoton).toBeGreaterThan(posNombre);
    expect(posDatos).toBeGreaterThan(posBoton);
    expect(html).toContain('href="tel:+34612345678"');
    // Sin botón de WhatsApp: el aviso es para que alguien coja el teléfono.
    expect(html).not.toContain("wa.me");
    expect(html).not.toContain("WhatsApp");
  });

  it("incluye la campaña y NO el horario: quedó depreciado en los formularios", () => {
    const { html, text } = renderLeadEmail({ clinic: "barbara-lizaur", row: lead });
    expect(html).toContain("bl-implantes-nov2026");
    expect(html).not.toContain("Prefiere que le llamen");
    expect(text).not.toContain("Prefiere que le llamen");
  });

  it("no inventa filas vacías: sin email ni horario no quedan huecos", () => {
    const sinExtras: LeadRow = { ...lead, email: undefined, horario: undefined, utms: {} };
    const { html } = renderLeadEmail({ clinic: "barbara-lizaur", row: sinExtras });
    expect(html).not.toContain(">Email<");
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

describe("Correo de lead · la campaña se lee por su nombre", () => {
  const base = {
    clinic: "kp-dental",
    row: { nombre: "Ana", telefono: "600111222", slug: "moratalaz", utms: { utm_campaign: "120252711511700104" } },
    redirect: "/gracias?lead_ok=1",
  };

  it("muestra el nombre cuando la campaña está en el mapa", () => {
    const { html, text } = renderLeadEmail(base as never);
    expect(html).toContain("KP | MORATALAZ | CBO 50 | IMPLANTES");
    expect(text).toContain("KP | MORATALAZ | CBO 50 | IMPLANTES");
  });

  it("con una campaña desconocida deja el id, nunca un hueco", () => {
    const { html } = renderLeadEmail({ ...base, row: { ...base.row, utms: { utm_campaign: "999999" } } } as never);
    expect(html).toContain("999999");
  });

  it("sin campaña no aparece la fila", () => {
    const { html } = renderLeadEmail({ ...base, row: { ...base.row, utms: {} } } as never);
    expect(html).not.toContain("Campaña");
  });

  it("Trinidad: el correo dice el servicio, no el slug de la landing", () => {
    const { subject, html } = renderLeadEmail({
      clinic: "trinidad-fonolla",
      row: { nombre: "Ana", telefono: "+34600111222", slug: "sonrisa" } as never,
      redirect: "/preguntas/?lead_id=tf-1",
    });
    expect(html).toContain("Le interesa");
    expect(html).toContain("Ortodoncia");
    expect(html).not.toContain(">Sonrisa<");
    expect(subject).toContain("Ortodoncia");
  });

  it("el aviso del paso 2 trae las respuestas del cuestionario", () => {
    const { html } = renderLeadEmail({
      clinic: "trinidad-fonolla",
      row: { nombre: "Ana", telefono: "+34600111222", slug: "sonrisa", step: 2 } as never,
      detalles: ["Dientes movidos: Sí", "Respiración: No"],
    });
    expect(html).toContain("Cuestionario");
    expect(html).toContain("Dientes movidos: Sí");
    expect(html).toContain("Respiración: No");
  });
});
