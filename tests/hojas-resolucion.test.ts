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

describe("una sola puerta · ningún adaptador escribe en una constante de id de hoja", () => {
  const ADAPTADORES = join(__dirname, "../functions/api/adapters");

  /**
   * Constantes `*_SHEET_ID*` que cada adaptador exporta: son la fuente del id
   * POR DEFECTO, y sólo `_lib/hojas.ts` las lee para construir su mapa.
   */
  function constantesExportadas(): Map<string, string> {
    const declaradas = new Map<string, string>();
    for (const archivo of readdirSync(ADAPTADORES).filter((nombre) => nombre.endsWith(".ts"))) {
      const codigo = readFileSync(join(ADAPTADORES, archivo), "utf8");
      for (const coincidencia of codigo.matchAll(/export const ([A-Z][A-Z0-9_]*_SHEET_ID[A-Z0-9_]*) =/g)) {
        declaradas.set(coincidencia[1], archivo);
      }
    }
    return declaradas;
  }

  /**
   * Código de una línea sin literales de texto ni comentario: el nombre de una
   * constante dentro de un mensaje (`"missing LAHERA_DENTAL_SHEET_ID: …"`) no
   * escribe en ninguna hoja, y un comentario tampoco.
   */
  function soloCodigo(linea: string): string {
    return linea
      .replace(/\/\/.*$/, "")
      .replace(/"(?:[^"\\]|\\.)*"/g, '""')
      .replace(/'(?:[^'\\]|\\.)*'/g, "''")
      .replace(/`(?:[^`\\]|\\.)*`/g, "``");
  }

  it("el destino de escritura sale de hojaDeClinica, nunca de una constante `*_SHEET_ID*`", () => {
    const archivos = readdirSync(ADAPTADORES).filter((nombre) => nombre.endsWith(".ts"));
    expect(archivos.length).toBeGreaterThan(0);
    const constantes = constantesExportadas();
    // Sin constantes no hay nada que vigilar: la prueba estaría mintiendo.
    expect(constantes.size).toBeGreaterThan(0);

    const violaciones: string[] = [];
    for (const archivo of archivos) {
      const codigo = readFileSync(join(ADAPTADORES, archivo), "utf8");
      const lineas = codigo.split(/\r?\n/);
      // Un adaptador con id por defecto tiene que pasar por la puerta única.
      const tieneConstante = [...constantes.values()].includes(archivo);
      if (tieneConstante && !codigo.includes("hojaDeClinica(")) {
        violaciones.push(`${archivo}: no resuelve su hoja por hojaDeClinica(...)`);
      }
      lineas.forEach((linea, indice) => {
        const codigoDeLaLinea = soloCodigo(linea);
        for (const constante of constantes.keys()) {
          if (!new RegExp(`\\b${constante}\\b`).test(codigoDeLaLinea)) continue;
          const numero = indice + 1;
          // (a) La declaración: aquí VIVE el id, no se escribe en él.
          if (new RegExp(`^export const ${constante} =`).test(codigoDeLaLinea.trim())) continue;
          // (b) Respaldo de la puerta única en la propia línea (`?? CONSTANTE`):
          // el id ya está en el mapa de `hojas.ts`, así que esta rama no se usa.
          if (codigoDeLaLinea.includes("hojaDeClinica(")) continue;
          // (c) Valor por defecto del parámetro de una guarda que valida un id
          // RECIBIDO (`laheraDentalSheetId`): no elige destino, sólo conserva el
          // mensaje para el dueño cuando el id llega vacío.
          if (
            new RegExp(
              `function\\s+\\w+\\([^)]*\\b\\w+\\s*:\\s*string(\\s*\\|\\s*undefined)?\\s*=\\s*${constante}\\s*\\)`,
            ).test(codigoDeLaLinea)
          ) {
            continue;
          }
          violaciones.push(
            `${archivo}:${numero} usa ${constante} como destino de escritura; ` +
              "la hoja sale de hojaDeClinica(...)",
          );
        }
      });
    }

    expect(violaciones, `adaptadores que escriben en una constante:\n${violaciones.join("\n")}`).toEqual([]);
  });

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
