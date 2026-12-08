import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * `situacion` es el texto que la clínica lee como situación del paciente. La
 * forma de pago es un campo cerrado aparte (`forma_pago`), así que repetirla
 * dentro del texto es un dato duplicado viajando por el camino equivocado: fue
 * lo que dejó el `DETALLE` con «Forma de pago» dos veces en el primer lead real
 * de KP.
 *
 * El adaptador ya lo neutraliza al escribir, pero el origen tiene que estar bien:
 * quien lea ese campo mañana (un CRM, una exportación) no debería encontrar ahí
 * una etiqueta que no es suya.
 */
const FORMULARIOS = ["FormLeadKp.astro", "FinanciacionKp.astro"];

describe("KP · la situación no repite etiquetas de otros campos", () => {
  it.each(FORMULARIOS)("%s no mete la forma de pago dentro de la situación", (fichero) => {
    const texto = readFileSync(join(import.meta.dirname, "..", "src", "components", fichero), "utf8");
    expect(texto).not.toContain("Forma de pago: Pago único");
  });
});
