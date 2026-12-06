import { describe, expect, it } from "vitest";
import {
  GOI_LEADS_HEADER,
  WHATSAPP_LINK_FORMULA,
  goiLeadsCells,
  goiPhoneTextCell,
} from "../functions/api/adapters/goi";
import type { LeadRow } from "../functions/api/adapters/base";

const row = {
  clinic: "goi",
  slug: "estetica",
  nombre: "Lucía",
  telefono: "600123123",
  horario: "tarde",
  consent: true,
  utms: {},
} as never as LeadRow;

/**
 * GOI ya no escribe `ENLACE WHATSAPP`: en su `LEADS` no existe esa columna y la
 * app no reclama ninguna que no pueda rellenar. La fórmula sigue viviendo aquí
 * porque es la MISMA que usan las pestañas de campaña de KP, que la importan de
 * este módulo: una sola definición para las hojas que sí la tienen.
 */
describe("GOI · enlace de WhatsApp", () => {
  it("la fila de LEADS no lleva la fórmula del enlace en ninguna columna", () => {
    const cells = goiLeadsCells(row, "2026-11-04T10:00:00.000Z");
    expect(Object.values(cells)).not.toContain(WHATSAPP_LINK_FORMULA);
    expect(Object.keys(cells)).not.toContain("ENLACE WHATSAPP");
    expect(GOI_LEADS_HEADER).not.toContain("ENLACE WHATSAPP");
  });

  it("la fórmula compartida arma el link con el teléfono de la fila y el mensaje de CONFIGURACION", () => {
    const f = WHATSAPP_LINK_FORMULA;
    expect(f.startsWith("=HYPERLINK(")).toBe(true);
    expect(f).toContain("https://api.whatsapp.com/send?phone=");
    // La fila destino no se conoce antes del append: el teléfono se resuelve
    // por columna D de la fila en la que la fórmula queda escrita.
    expect(f).toContain('INDIRECT("D" & ROW())');
    // El mensaje vive en la hoja para que la clínica lo edite sin tocar código.
    expect(f).toContain("ENCODEURL(CONFIGURACION!$B$1)");
    expect(f).toContain("&app_absent=1");
    expect(f.endsWith('; "ENLACE WHATSAPP")')).toBe(true);
  });

  it("el teléfono viaja como TEXTO y conserva el `+` y los ceros", () => {
    expect(goiPhoneTextCell("+34600111222")).toBe("'+34600111222");
    expect(goiPhoneTextCell("600123123")).toBe("'600123123");
    expect(goiPhoneTextCell("+44 7700 900123")).toBe("'+44 7700 900123");
    // Sin teléfono no hay celda: nunca un apóstrofo suelto ni un 0 inventado.
    expect(goiPhoneTextCell("")).toBe("");
    expect(goiPhoneTextCell(undefined)).toBe("");
    expect(goiPhoneTextCell("   ")).toBe("");
  });
});
