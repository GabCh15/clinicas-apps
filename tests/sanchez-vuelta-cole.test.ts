import { describe, expect, it } from "vitest";
import {
  SANCHEZ_SHEET_HEADER,
  SANCHEZ_TAB_INFANTIL,
  SANCHEZ_TAB_VUELTA_COLE,
  leadRowToSanchezValues,
  resolveSanchezTab,
} from "../functions/api/adapters/sanchez-arranz";

/**
 * vuelta-cole → pestaña propia `LEADS_VUELTA AL COLE`
 * con header/valores de familia infantil (mismas columnas que LEADS_JORNADA).
 */
describe("vuelta-cole va a LEADS_VUELTA AL COLE (familia infantil)", () => {
  it('resolveSanchezTab({slug:"vuelta-cole"}) es "LEADS_VUELTA AL COLE"', () => {
    expect(SANCHEZ_TAB_VUELTA_COLE).toBe("LEADS_VUELTA AL COLE");
    expect(resolveSanchezTab({ slug: "vuelta-cole" })).toBe(SANCHEZ_TAB_VUELTA_COLE);
  });

  it("ese tab usa header/valores infantil (FECHA, NOMBRE, MÓVIL, EMAIL, HIJO, EDAD)", () => {
    expect(SANCHEZ_SHEET_HEADER).toEqual(["FECHA", "NOMBRE", "MÓVIL", "EMAIL", "HIJO", "EDAD"]);
    const values = leadRowToSanchezValues(
      {
        nombre: "Madre Test",
        telefono: "+34612345678",
        email: "m@test.com",
        hijo: "Pepe",
        edad: "5",
        slug: "vuelta-cole",
        consent: true as const,
        clinic: "sanchez-arranz",
        utms: {},
      },
      "2026-09-29T00:00:00.000Z",
    );
    expect(values).toHaveLength(SANCHEZ_SHEET_HEADER.length);
    expect(values).toEqual([
      "2026-09-29T00:00:00.000Z",
      "Madre Test",
      "+34612345678",
      "m@test.com",
      "Pepe",
      "5",
    ]);
    // Control: jornada-infantil sigue en infantil
    expect(resolveSanchezTab({ slug: "jornada-infantil" })).toBe(SANCHEZ_TAB_INFANTIL);
  });
});
