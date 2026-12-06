import { describe, expect, it } from "vitest";
import { leadRowToSanchezValues } from "../functions/api/adapters/sanchez-arranz";

const baseRow = {
  nombre: "Lucía Gil",
  telefono: "+34612345678",
  email: "lucia@example.com",
  hijo: "Hugo",
  consent: true as const,
  clinic: "sanchez-arranz",
  utms: {},
};

describe("sanchez EDAD: nunca se persiste (solo routing)", () => {
  it('7-o-mas → columna EDAD "" (no ensucia el Sheet)', () => {
    const values = leadRowToSanchezValues({ ...baseRow, edad: "7-o-mas" }, "2026-01-01T00:00:00.000Z");
    expect(values[5]).toBe("");
  });

  it('6-o-menos → columna EDAD "" (los peques van al tab temprano, no a jornada)', () => {
    const values = leadRowToSanchezValues({ ...baseRow, edad: "6-o-menos" }, "2026-01-01T00:00:00.000Z");
    expect(values[5]).toBe("");
  });
});
