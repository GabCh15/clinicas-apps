/**
 * El alta de una clínica del estándar no puede escribir con `values:append`.
 *
 * `append` no ancla en la columna A: Google detecta el bloque de datos y añade
 * donde lo encuentra. Así se escribieron corridas las filas de Lahera y de GOI
 * el 2026-12-05 —el `ID` bajo `SLUG`, el `NOMBRE` bajo `TELEFONO`— y el paso 2
 * del cuestionario devolvía 404 al paciente.
 *
 * El arreglo no es acordarse: la escritura anclada vive en `escribirFilaAnclada`
 * (`functions/api/adapters/sheets.ts`), que calcula la fila y hace el `PUT` con
 * rango explícito, con el `append` solo como red si el `PUT` falla. Estos tests
 * impiden que un adaptador del estándar vuelva al camino viejo.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = join(__dirname, "..");
const ADAPTADORES = join(RAIZ, "functions/api/adapters");

function fuente(archivo: string): string {
  return readFileSync(join(ADAPTADORES, archivo), "utf8");
}

/** Clínicas con UNA `LEADS` de 34 columnas: las del estándar de la casa. */
const ESTANDAR = ["lahera-dental.ts", "goi.ts", "barbara-lizaur.ts", "trinidad-fonolla.ts"];

describe("escritura del alta · anclada en la columna A", () => {
  it("las clínicas del estándar no llaman a `append` para escribir un alta", () => {
    for (const archivo of ESTANDAR) {
      const codigo = fuente(archivo);
      expect(codigo, `${archivo} no puede usar appendValuesRow para el alta`).not.toContain("appendValuesRow(");
      expect(codigo, `${archivo} no puede usar ensureHeaderAndAppend`).not.toContain("ensureHeaderAndAppend");
    }
  });

  it("el respaldo con `append` vive en un solo sitio: el helper compartido", () => {
    const hoja = fuente("sheets.ts");
    expect(hoja).toContain("export async function escribirFilaAnclada");
    expect(hoja).toContain("export function filaAnclada");
    // El único `appendValuesRow(` del helper es el del respaldo.
    expect(hoja.split("appendValuesRow(").length - 1).toBeGreaterThanOrEqual(2);
  });

  it("Lahera y GOI escriben por el helper, no con su propia copia de la lógica", () => {
    for (const archivo of ["lahera-dental.ts", "goi.ts"]) {
      expect(fuente(archivo), `${archivo} tiene que escribir con escribirFilaAnclada`).toContain(
        "escribirFilaAnclada(",
      );
    }
  });
});
