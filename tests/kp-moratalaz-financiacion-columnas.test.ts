/**
 * La financiación de las sedes de KP vive en `DETALLE`, no en columnas propias.
 *
 * El estándar de la casa tiene 34 columnas iguales para todas las clínicas: lo
 * particular de cada una va en `DETALLE`, una etiqueta por dato. `FORMA DE PAGO`
 * es de la clínica (su desplegable), así que la app no escribe ahí: escribe
 * `Forma de pago: …`, `Nómina: …` y `Cuota: …` en el detalle.
 *
 * El formulario manda claves (`mensualidades`, `si`, `150-400`); la hoja guarda
 * la etiqueta que leería una recepcionista.
 */
import { describe, expect, it } from "vitest";
import {
  CUOTA_LABEL,
  FORMA_PAGO_LABEL,
  kpLeadDetail,
  kpLeadsCells,
  fusionarDetalleKp,
} from "../functions/api/adapters/kp-dental";
import type { LeadRow } from "../functions/api/adapters/base";

const base: LeadRow = {
  nombre: "Ana Pérez",
  telefono: "+34600111222",
  consent: true,
  clinic: "kp-dental",
  slug: "moratalaz",
  utms: {},
};

describe("financiación de las sedes de KP en DETALLE", () => {
  it("cada respuesta cerrada cae en su etiqueta, en texto legible", () => {
    const cells = kpLeadsCells({
      ...base,
      forma_pago: "mensualidades",
      nomina: "si",
      cuota_mensual: "150-400",
    });
    expect(cells.DETALLE).toBe(
      "Sede: Moratalaz · Forma de pago: Mensualidades · Nómina: Sí · Cuota: Entre 150 y 400 €/mes",
    );
  });

  it("no escribe etiquetas vacías: sin respuesta no hay dato", () => {
    expect(kpLeadDetail(base)).toBe("Sede: Moratalaz");
  });

  it("la sede es SIEMPRE el primer label", () => {
    const detalle = kpLeadDetail({
      ...base,
      slug: "av-asturias",
      situacion: "Le falta una muela",
      forma_pago: "pago-unico",
    });
    expect(detalle.startsWith("Sede: Av. Asturias · ")).toBe(true);
    expect(detalle).toContain("Situación: Le falta una muela");
    expect(detalle).toContain("Forma de pago: Pago único");
  });

  it("Avenida de Asturias también recibe financiación: tiene el mismo segundo paso", () => {
    const cells = kpLeadsCells({
      ...base,
      slug: "av-asturias",
      forma_pago: "mensualidades",
      nomina: "si",
      cuota_mensual: "150-400",
    });
    expect(cells.DETALLE).toContain("Sede: Av. Asturias");
    expect(cells.DETALLE).toContain("Forma de pago: Mensualidades");
  });

  it("las etiquetas cubren todas las opciones que ofrece el formulario", () => {
    expect(Object.keys(FORMA_PAGO_LABEL).sort()).toEqual(["ahora-no", "mensualidades", "pago-unico"]);
    expect(Object.keys(CUOTA_LABEL).sort()).toEqual(["150-400", "mas-400", "menos-150"]);
  });

  it("un valor que no reconocemos se escribe tal cual: nunca se pierde la respuesta", () => {
    expect(kpLeadDetail({ ...base, forma_pago: "lo-que-sea" })).toContain("Forma de pago: lo-que-sea");
  });
});

describe("el paso 2 fusiona la financiación sin borrar lo del paso 1", () => {
  const previo = "Sede: Moratalaz · Situación: Le falta una muela · Nota de la clínica: llamar por la tarde";

  it("conserva lo que no es financiación y pone delante lo nuevo", () => {
    const detalle = fusionarDetalleKp(previo, {
      ...base,
      step: 2,
      forma_pago: "mensualidades",
      nomina: "no",
      cuota_mensual: "menos-150",
    });
    expect(detalle).toBe(
      "Sede: Moratalaz · Forma de pago: Mensualidades · Nómina: No · Cuota: Menos de 150 €/mes · " +
        "Situación: Le falta una muela · Nota de la clínica: llamar por la tarde",
    );
  });

  it("no repite la sede ni la financiación que ya estaba: la reemplaza", () => {
    const yaEstaba = "Sede: Moratalaz · Forma de pago: Pago único · Situación: Le falta una muela";
    const detalle = fusionarDetalleKp(yaEstaba, {
      ...base,
      step: 2,
      forma_pago: "mensualidades",
      nomina: "si",
      cuota_mensual: "150-400",
    });
    expect(detalle.match(/Sede: Moratalaz/g)).toHaveLength(1);
    expect(detalle.match(/Forma de pago:/g)).toHaveLength(1);
    expect(detalle).not.toContain("Pago único");
  });

  it("sin DETALLE previo escribe el detalle del paso 2 tal cual", () => {
    expect(fusionarDetalleKp("", { ...base, step: 2, forma_pago: "ahora-no" })).toBe(
      "Sede: Moratalaz · Forma de pago: No puede invertir ahora",
    );
  });
});
