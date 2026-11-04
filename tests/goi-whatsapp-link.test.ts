import { describe, expect, it } from "vitest";
import { GOI_SHEET_HEADER, WHATSAPP_LINK_FORMULA, leadRowToAppendValues } from "../functions/api/adapters/goi";

const row = {
  clinic: "goi",
  slug: "estetica",
  nombre: "Lucía",
  telefono: "600123123",
  horario: "tarde",
  consent: true,
  utms: {},
} as never;

describe("GOI · enlace de WhatsApp en la fila del lead", () => {
  it("la columna 10 de la cabecera es ENLACE WHATSAPP", () => {
    expect(GOI_SHEET_HEADER[9]).toBe("ENLACE WHATSAPP");
  });

  it("la fila lleva la fórmula, no texto plano", () => {
    const values = leadRowToAppendValues(row, "2026-11-04T10:00:00.000Z");
    expect(values).toHaveLength(30);
    expect(values[9]).toBe(WHATSAPP_LINK_FORMULA);
  });

  it("la fórmula arma el link con el teléfono de la fila y el mensaje de CONFIGURACION", () => {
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

  it("no pisa las columnas que son de la clínica", () => {
    const values = leadRowToAppendValues(row, "2026-11-04T10:00:00.000Z");
    for (const idx of [5, 6, 7, 8, 10, 11, 12, 18, 19, 22]) {
      expect(values[idx], "índice " + idx).toBe("");
    }
  });
});
