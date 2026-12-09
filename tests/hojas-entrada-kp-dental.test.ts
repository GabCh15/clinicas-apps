/**
 * El ciclo adaptador → `_lib/hojas.ts` → adaptador no puede dejar en `undefined`
 * lo que otro adaptador usa.
 *
 * Los adaptadores resuelven su hoja por `hojaDeClinica` (`_lib/hojas.ts`) y
 * `hojas.ts` importa la constante de id de cada adaptador para construir su
 * mapa: hay un ciclo. Mientras nadie capture el VALOR de una función al
 * evaluarse, el ciclo es inocuo (las llamadas ocurren después). Pero un alias
 * `export const otro = formatoDeKp` sí captura el valor, y si el módulo de
 * entrada es `kp-dental`, ese adaptador aún no ha terminado de evaluarse cuando
 * `barbara-lizaur` y `trinidad-fonolla` lo leen: el alias queda `undefined` y el
 * alta del lead revienta con «is not a function».
 *
 * Por eso este fichero importa `kp-dental` PRIMERO: es el orden que reproduce el
 * fallo, y es el orden de cualquier otro fichero de pruebas que entre por ahí.
 * El caso se prueba por comportamiento (el formateador devuelve la fecha), no
 * mirando si el alias es una función.
 */
import { formatKpCampaignDate, kpDentalAdapter } from "../functions/api/adapters/kp-dental";
import { formatBarbaraLizaurDate } from "../functions/api/adapters/barbara-lizaur";
import { formatTrinidadFonollaDate } from "../functions/api/adapters/trinidad-fonolla";
import { describe, expect, it } from "vitest";

/** Instante fijo en UTC; Madrid va una hora por delante en enero. */
const INSTANTE = "2024-01-05T10:07:00.000Z";
const FECHA_ESPERADA = "05/01/2024 11:07";

describe("con kp-dental como módulo de entrada, los formateadores compartidos siguen funcionando", () => {
  it("kp-dental formatea la fecha de la fila", () => {
    expect(formatKpCampaignDate(INSTANTE)).toBe(FECHA_ESPERADA);
  });

  it("barbara-lizaur formatea la misma fecha (su alias no se evalúa antes de tiempo)", () => {
    expect(formatBarbaraLizaurDate(INSTANTE)).toBe(FECHA_ESPERADA);
  });

  it("trinidad-fonolla formatea la misma fecha (su alias no se evalúa antes de tiempo)", () => {
    expect(formatTrinidadFonollaDate(INSTANTE)).toBe(FECHA_ESPERADA);
  });

  it("una fecha inválida sigue resolviendo a vacío: nunca se inventa un instante", () => {
    expect(formatBarbaraLizaurDate("no-es-una-fecha")).toBe("");
    expect(formatTrinidadFonollaDate("no-es-una-fecha")).toBe("");
  });

  it("el adaptador de kp-dental sigue siendo el mismo objeto exportado", () => {
    expect(typeof kpDentalAdapter.persistLead).toBe("function");
  });
});
