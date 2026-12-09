/**
 * Una sola fuente de verdad para la hoja de cada clínica.
 *
 * `hojaDeClinica` es la ÚNICA resolución del id de hoja que usan los caminos
 * que no son de leads (hoy el clic de WhatsApp). Prefiere `SHEET_ID_<CLINICA>`
 * y, si no está, cae al id por defecto del adaptador de esa clínica.
 *
 * Aquí se impide la deriva: el id por defecto de la resolución tiene que ser el
 * mismo que exporta el adaptador de la clínica. Si mañana alguien cambia uno de
 * los dos lados (o vuelve a escribir un id a mano en la resolución), salta.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { hojaDeClinica } from "../functions/api/_lib/hojas";
import { GOI_SHEET_ID_DEFAULT } from "../functions/api/adapters/goi";
import { FADES_SHEET_ID_DEFAULT } from "../functions/api/adapters/fades";
import { DOCTOR_TOURON_SHEET_ID_DEFAULT } from "../functions/api/adapters/doctor-touron";
import { BARBARA_LIZAUR_SHEET_ID_DEFAULT } from "../functions/api/adapters/barbara-lizaur";
import { TRINIDAD_FONOLLA_SHEET_ID_DEFAULT } from "../functions/api/adapters/trinidad-fonolla";
import { KP_DENTAL_SHEET_ID_DEFAULT } from "../functions/api/adapters/kp-dental";
import { LAHERA_DENTAL_SHEET_ID } from "../functions/api/adapters/lahera-dental";

/** Clínica → id por defecto que usa SU adaptador de leads. */
const DEFAULTS_POR_ADAPTADOR: Record<string, string> = {
  goi: GOI_SHEET_ID_DEFAULT,
  fades: FADES_SHEET_ID_DEFAULT,
  "doctor-touron": DOCTOR_TOURON_SHEET_ID_DEFAULT,
  "barbara-lizaur": BARBARA_LIZAUR_SHEET_ID_DEFAULT,
  "trinidad-fonolla": TRINIDAD_FONOLLA_SHEET_ID_DEFAULT,
  "kp-dental": KP_DENTAL_SHEET_ID_DEFAULT,
  "lahera-dental": LAHERA_DENTAL_SHEET_ID,
};

describe("hojaDeClinica · una sola resolución del id de hoja", () => {
  it("prefiere SHEET_ID_<CLINICA> cuando está", () => {
    expect(hojaDeClinica("kp-dental", { SHEET_ID_KP_DENTAL: "hoja-explicita" })).toBe(
      "hoja-explicita",
    );
    // La variable se recorta: un espacio de más no invalida la hoja.
    expect(hojaDeClinica("goi", { SHEET_ID_GOI: "  hoja-goi  " })).toBe("hoja-goi");
  });

  it("sin la variable cae al id por defecto del adaptador de esa clínica", () => {
    for (const [clinic, expected] of Object.entries(DEFAULTS_POR_ADAPTADOR)) {
      expect(hojaDeClinica(clinic, {}), clinic).toBe(expected);
      // Un valor vacío es «no está»: no se escribe en una hoja "".
      expect(
        hojaDeClinica(clinic, { [`SHEET_ID_${clinic.toUpperCase().replace(/-/g, "_")}`]: "   " }),
        clinic,
      ).toBe(expected);
    }
  });

  it("el id por defecto de la resolución coincide con el del adaptador de la clínica", () => {
    // Sin variable de entorno, resolución y adaptador deben dar el mismo id.
    for (const [clinic, adapterId] of Object.entries(DEFAULTS_POR_ADAPTADOR)) {
      expect(hojaDeClinica(clinic, {}), `${clinic}: deriva con su adaptador`).toBe(adapterId);
    }
  });

  it("una clínica sin adaptador con id (template) no inventa una hoja", () => {
    expect(hojaDeClinica("template", {})).toBeUndefined();
  });

  it("una clínica que no existe tampoco inventa una hoja", () => {
    expect(hojaDeClinica("clinica-inventada", {})).toBeUndefined();
  });
});

describe("una sola puerta · ningún adaptador resuelve la hoja por su cuenta", () => {
  const ADAPTADORES = join(__dirname, "../functions/api/adapters");

  it("los adaptadores no leen `SHEET_ID_<CLINICA>` del entorno: eso vive sólo en hojaDeClinica", () => {
    const archivos = readdirSync(ADAPTADORES).filter((archivo) => archivo.endsWith(".ts"));
    expect(archivos.length).toBeGreaterThan(0);
    for (const archivo of archivos) {
      const codigo = readFileSync(join(ADAPTADORES, archivo), "utf8");
      // Los cinco caminos viejos (`sheetIdFor` de tres adaptadores, el del
      // registro y el de template) construían el nombre y leían el entorno.
      expect(codigo, `${archivo} resuelve la hoja por su cuenta`).not.toContain("env[`SHEET_ID_");
    }
  });
});
