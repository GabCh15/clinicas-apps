import { describe, expect, it } from "vitest";
import {
  SANCHEZ_SHEET_HEADER,
  SANCHEZ_TAB_INFANTIL,
  SANCHEZ_TAB_VUELTA_COLE,
  SANCHEZ_VUELTA_COLE_HEADER,
  leadRowToVueltaColeValues,
  resolveSanchezTab,
} from "../functions/api/adapters/sanchez-arranz";

/**
 * vuelta-cole → pestaña propia `LEADS_VUELTA AL COLE`
 * con el header real del Sheet (5 columnas, sin HIJO ni EDAD).
 */
describe("vuelta-cole va a LEADS_VUELTA AL COLE (familia infantil)", () => {
  it('resolveSanchezTab({slug:"vuelta-cole"}) es "LEADS_VUELTA AL COLE"', () => {
    expect(SANCHEZ_TAB_VUELTA_COLE).toBe("LEADS_VUELTA AL COLE");
    expect(resolveSanchezTab({ slug: "vuelta-cole" })).toBe(SANCHEZ_TAB_VUELTA_COLE);
  });

  it('ese tab usa su header real (FECHA ENTRADA, años, NOMBRE, MÓVIL, EMAIL)', () => {
    expect(SANCHEZ_VUELTA_COLE_HEADER).toEqual(["FECHA ENTRADA", "años", "NOMBRE", "MÓVIL", "EMAIL"]);
    // LEADS_JORNADA intacta (6 columnas con HIJO y EDAD)
    expect(SANCHEZ_SHEET_HEADER).toEqual(["FECHA", "NOMBRE", "MÓVIL", "EMAIL", "HIJO", "EDAD"]);
    const values = leadRowToVueltaColeValues(
      {
        nombre: "Madre Test",
        telefono: "+34612345678",
        email: "m@test.com",
        slug: "vuelta-cole",
        consent: true as const,
        clinic: "sanchez-arranz",
        utms: {},
      },
      "2026-09-29T00:00:00.000Z",
    );
    expect(values).toHaveLength(SANCHEZ_VUELTA_COLE_HEADER.length);
    expect(values).toEqual([
      "2026-09-29T00:00:00.000Z",
      "",
      "Madre Test",
      "+34612345678",
      "m@test.com",
    ]);
    // Control: jornada-infantil sigue en infantil
    expect(resolveSanchezTab({ slug: "jornada-infantil" })).toBe(SANCHEZ_TAB_INFANTIL);
  });
});
