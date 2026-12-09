/**
 * Un botón de WhatsApp sin declarar no puede pasar inadvertido.
 *
 * El smoke sólo pulsa el botón que la declaración nombra; si la página tiene
 * otros `[data-wa]` (o si la declaración dice que no hay ninguno y sí lo hay),
 * el recorrido no lo ve. Es el hueco que dejó `/sonrisa` de Trinidad: su
 * `whatsapp: null` es correcto SÓLO si de verdad no hay botones.
 *
 * Estas pruebas fijan la frontera del veredicto: cuántos botones hay en la
 * página y qué declara la entrada. No abren navegador.
 */
import { describe, expect, it } from "vitest";
import { LANDINGS } from "../smoke/landings.config.mjs";
import { evaluarLanding } from "../smoke/plan.mjs";

const LANDING = {
  clave: "prueba",
  clinica: "kp-dental",
  ruta: "/prueba",
  host: "https://prueba.test",
  formulario: "#formulario",
  campos: [],
  espera: "/gracias",
  estandar: false,
  hoja: { id: "hoja-de-prueba", tab: "LEADS", columnaId: "ID" },
  whatsapp: null,
  razonSinWhatsapp: "la landing no publica WhatsApp en la raíz",
  pixel: { espera: [], prohibe: [] },
};

const OBSERVACION = {
  status: 200,
  urlFinal: "https://prueba.test/gracias",
  errores: [],
  excepciones: [],
  peticiones: [
    { url: "https://prueba.test/api/lead", metodo: "POST", status: 200, cuerpo: { ok: true, lead_id: "kp-1" } },
  ],
  pixelEventos: [],
  envio: null,
};

const HOJA = { estado: "encontrada", fila: 2, cabecera: [], valores: [] };
const BOTON = { sitio: "contacto", id: "", texto: "Escríbenos por WhatsApp" };

function evaluar(extra: Record<string, unknown>, landing: Record<string, unknown> = LANDING) {
  return evaluarLanding(landing, { ...OBSERVACION, ...extra }, { hoja: HOJA });
}

describe("la declaración de WhatsApp se contrasta con los [data-wa] de la página", () => {
  it("una entrada con whatsapp: null y botones en la página es ROJA y dice cuántos y dónde", () => {
    const evaluacion = evaluar({
      whatsappBotones: [BOTON, { sitio: "flotante", id: "burbuja", texto: "WhatsApp" }],
    });
    expect(evaluacion.estado).toBe("rojo");
    const causas = evaluacion.causas.join(" ");
    expect(causas).toContain("whatsapp: null");
    expect(causas).toContain("2");
    expect(causas).toContain('[data-wa="contacto"]');
    expect(causas).toContain('[data-wa="flotante"]');
    expect(causas).toContain("#burbuja");
    expect(causas).toContain("la landing no publica WhatsApp en la raíz");
  });

  it("una entrada que declara botón y una página sin ningún [data-wa] es ROJA", () => {
    const landing = {
      ...LANDING,
      whatsapp: { selector: '[data-wa="contacto"]' },
      razonSinWhatsapp: undefined,
    };
    const evaluacion = evaluar({ whatsappBotones: [] }, landing);
    expect(evaluacion.estado).toBe("rojo");
    const causas = evaluacion.causas.join(" ");
    expect(causas).toContain('[data-wa="contacto"]');
    expect(causas).toContain("no tiene ningún");
  });

  it("un botón declarado y presente es verde", () => {
    const landing = { ...LANDING, whatsapp: { selector: '[data-wa="contacto"]' } };
    const evaluacion = evaluar({ whatsappBotones: [BOTON] }, landing);
    expect(evaluacion.estado).toBe("verde");
  });

  it("whatsapp: null sin botones sigue siendo verde: la razón es válida", () => {
    const evaluacion = evaluar({ whatsappBotones: [] });
    expect(evaluacion.estado).toBe("verde");
  });

  it("sin la medición (observación sintética) no se inventa un veredicto", () => {
    const evaluacion = evaluar({});
    expect(evaluacion.estado).toBe("verde");
    expect(evaluacion.causas).toEqual([]);
  });
});

describe("la declaración de botones de las landings reales", () => {
  it("cada landing con whatsapp: null escribe por qué (no se inventa la ausencia)", () => {
    for (const landing of LANDINGS) {
      if (landing.whatsapp !== null) continue;
      expect(typeof landing.razonSinWhatsapp, landing.clave).toBe("string");
      expect(landing.razonSinWhatsapp.trim().length, landing.clave).toBeGreaterThan(10);
    }
  });
});
