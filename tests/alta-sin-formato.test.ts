/**
 * El alta NO escribe formato: la fuente y el tamaño los manda la hoja.
 *
 * Decisión del dueño (2026-12-06): el aspecto de cada columna vive en la celda,
 * como ya está hoy en las nueve hojas. Un alta manda el VALOR; si el código
 * empezara a mandar `textFormat` pisaría lo que la clínica tenga puesto (un
 * `NOMBRE` en negrita, una columna más estrecha) y lo haría sin avisar.
 *
 * La única excepción es la pestaña técnica de Dentalara, que es nuestra y se
 * escribe con formato a propósito (`buildDentalaraCellFormat`). Por eso la regla
 * no es «no existe formato en el repo» sino «los adaptadores de leads no lo
 * usan»: el que lo necesite tendrá que tocar este test y explicar por qué.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ADAPTADORES = join(__dirname, "../functions/api/adapters");

/** Adaptadores cuya escritura es de un alta de lead (no de una pestaña técnica). */
const ADAPTADORES_DE_LEADS = readdirSync(ADAPTADORES)
  .filter((archivo) => archivo.endsWith(".ts"))
  .filter((archivo) => !["sheets.ts", "base.ts", "template.ts"].includes(archivo));

describe("el alta manda el valor, no el formato", () => {
  it("ningún adaptador de leads escribe fuente, tamaño ni color de celda", () => {
    const culpables = [];
    for (const archivo of ADAPTADORES_DE_LEADS) {
      const codigo = readFileSync(join(ADAPTADORES, archivo), "utf8");
      // `userEnteredFormat` es el único sitio donde vive un textFormat, un
      // numberFormat o un backgroundColor. Una mención en un comentario no
      // escribe nada: se descartan las líneas de comentario antes de mirar.
      const lineas = codigo
        .split("\n")
        .filter((linea) => !/^\s*(\*|\/\/|\/\*)/.test(linea))
        .join("\n");
      if (/userEnteredFormat/.test(lineas)) culpables.push(archivo);
    }
    expect(culpables, "estos adaptadores escriben formato en el alta").toEqual([]);
  });

  it("la pestaña técnica de Dentalara sigue siendo la excepción, y vive en sheets.ts", () => {
    const hoja = readFileSync(join(ADAPTADORES, "sheets.ts"), "utf8");
    expect(hoja).toContain("buildDentalaraCellFormat");
    expect(hoja).toContain("userEnteredFormat");
  });
});
