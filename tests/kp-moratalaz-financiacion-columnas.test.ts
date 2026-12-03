/**
 * La financiación de Moratalaz vive en SU pestaña, en tres columnas propias, no
 * en la consolidada `LEADS`: `LEADS` es la cola técnica con la misma forma en las
 * ocho hojas, y esto es una calificación de la clínica (salud y dinero).
 *
 * El formulario manda claves (`mensualidades`, `si`, `150-400`); la hoja guarda
 * la etiqueta que leería una recepcionista.
 */
import { describe, expect, it } from "vitest";
import { kpCampaignCells, FORMA_PAGO_LABEL, CUOTA_LABEL } from "../functions/api/adapters/kp-dental";
import type { LeadRow } from "../functions/api/adapters/base";

const base: LeadRow = {
  nombre: "Ana Pérez",
  telefono: "+34600111222",
  consent: true,
  clinic: "kp-dental",
  slug: "moratalaz",
  utms: {},
};

describe("financiación de Moratalaz en su pestaña", () => {
  it("cada respuesta cerrada cae en su columna, en etiqueta legible", () => {
    const cells = kpCampaignCells({
      ...base,
      forma_pago: "mensualidades",
      nomina: "si",
      cuota_mensual: "150-400",
    });
    expect(cells["FORMA DE PAGO"]).toBe("Mensualidades");
    expect(cells["NÓMINA"]).toBe("Sí");
    expect(cells["CUOTA MENSUAL"]).toBe("Entre 150 y 400 €/mes");
  });

  it("no escribe columnas vacías: si no hay respuesta, no hay celda", () => {
    const cells = kpCampaignCells(base);
    expect(cells).not.toHaveProperty("FORMA DE PAGO");
    expect(cells).not.toHaveProperty("NÓMINA");
    expect(cells).not.toHaveProperty("CUOTA MENSUAL");
  });

  it("Avenida de Asturias también recibe financiación: tiene el mismo segundo paso", () => {
    const cells = kpCampaignCells({
      ...base,
      slug: "av-asturias",
      forma_pago: "mensualidades",
      nomina: "si",
      cuota_mensual: "150-400",
    });
    expect(cells["FORMA DE PAGO"]).toBe("Mensualidades");
    expect(cells["NÓMINA"]).toBe("Sí");
    expect(cells["CUOTA MENSUAL"]).toBe("Entre 150 y 400 €/mes");
  });

  it("las etiquetas cubren todas las opciones que ofrece el formulario", () => {
    expect(Object.keys(FORMA_PAGO_LABEL).sort()).toEqual(["ahora-no", "mensualidades", "pago-unico"]);
    expect(Object.keys(CUOTA_LABEL).sort()).toEqual(["150-400", "mas-400", "menos-150"]);
  });
});
