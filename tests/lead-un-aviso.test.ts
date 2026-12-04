import { describe, expect, it, beforeEach } from "vitest";
import { esReenvioReciente, olvidarReenvios, sinConversion } from "../functions/api/lead";

/**
 * Dos reglas que evitan mirar mal los números de Meta y la bandeja de la clínica:
 *
 * 1. El spam del honeypot no puede convertir: no se guarda fila, así que no
 *    puede existir una conversión (`sinConversion`).
 * 2. Reenviar el mismo formulario en minutos no repite el aviso, aunque la hoja
 *    se quede con dos filas (decisión del dueño: los duplicados en la hoja no
 *    molestan; el doble email sí).
 */
describe("sinConversion", () => {
  it("quita lead_ok=1 del destino y deja la misma página", () => {
    expect(sinConversion("/gracias?lead_ok=1")).toBe("/gracias");
  });

  it("respeta los demás parámetros", () => {
    expect(sinConversion("/gracias?lead_ok=1&id=abc")).toBe("/gracias?id=abc");
    expect(sinConversion("/gracias?id=abc&lead_ok=1")).toBe("/gracias?id=abc");
  });

  it("no toca un destino que ya no convertía", () => {
    expect(sinConversion("/gracias-cordoba/")).toBe("/gracias-cordoba/");
    expect(sinConversion("/preguntas?lead_id=ld-1")).toBe("/preguntas?lead_id=ld-1");
  });
});

describe("esReenvioReciente", () => {
  beforeEach(() => olvidarReenvios());

  it("el primer envío avisa", () => {
    expect(esReenvioReciente("kp-dental", "moratalaz", "600111222", "Farida Chentouf")).toBe(false);
  });

  it("el mismo paciente, mismo teléfono y mismo nombre en minutos no avisa otra vez", () => {
    const t0 = 1_000_000;
    expect(esReenvioReciente("kp-dental", "moratalaz", "600111222", "Farida Chentouf", t0)).toBe(false);
    expect(esReenvioReciente("kp-dental", "moratalaz", "+34 600 111 222", "farida  chentouf", t0 + 67_000)).toBe(true);
  });

  it("otro nombre con el mismo teléfono sí avisa: pueden ser dos personas", () => {
    const t0 = 2_000_000;
    esReenvioReciente("kp-dental", "moratalaz", "600111222", "Farida Chentouf", t0);
    expect(esReenvioReciente("kp-dental", "moratalaz", "600111222", "Inma Chentouf", t0 + 30_000)).toBe(false);
  });

  it("la otra sede de la misma clínica sí avisa: son destinos distintos", () => {
    const t0 = 3_500_000;
    esReenvioReciente("kp-dental", "moratalaz", "600111222", "Farida Chentouf", t0);
    expect(esReenvioReciente("kp-dental", "av-asturias", "600111222", "Farida Chentouf", t0 + 30_000)).toBe(false);
  });

  it("otra clínica con el mismo paciente sí avisa", () => {
    const t0 = 3_000_000;
    esReenvioReciente("kp-dental", "moratalaz", "600111222", "Farida Chentouf", t0);
    expect(esReenvioReciente("goi", "estetica", "600111222", "Farida Chentouf", t0 + 30_000)).toBe(false);
  });

  it("pasada la ventana vuelve a avisar: es otro día, es otro lead", () => {
    const t0 = 4_000_000;
    esReenvioReciente("kp-dental", "moratalaz", "600111222", "Farida Chentouf", t0);
    expect(esReenvioReciente("kp-dental", "moratalaz", "600111222", "Farida Chentouf", t0 + 11 * 60 * 1000)).toBe(false);
  });

  it("sin teléfono o sin nombre no bloquea nada", () => {
    expect(esReenvioReciente("kp-dental", "moratalaz", "", "Farida", 5_000_000)).toBe(false);
    expect(esReenvioReciente("kp-dental", "moratalaz", "600111222", "  ", 5_000_000)).toBe(false);
  });
});
