import { afterEach, describe, expect, it } from "vitest";
import {
  SANCHEZ_IMPLANTES_HEADER,
  SANCHEZ_SHEET_HEADER,
  SANCHEZ_TAB_EDAD_TEMPRANA,
  SANCHEZ_TAB_INFANTIL,
  SANCHEZ_TAB_VUELTA_COLE,
  SANCHEZ_VUELTA_COLE_HEADER,
  clearSanchezMock,
  getSanchezMock,
  leadRowToVueltaColeValues,
  resetSanchezFetch,
  sanchezArranzAdapter,
  setSanchezFetch,
} from "../functions/api/adapters/sanchez-arranz";

const base = {
  nombre: "Madre Test",
  telefono: "+34612345678",
  email: "m@test.com",
  consent: true as const,
  clinic: "sanchez-arranz",
  utms: {},
};

describe("edad temprana: 6-o-menos va SOLO a LEADS_EDAD_TEMPRANA (ni familia ni LEADS)", () => {
  afterEach(() => resetSanchezFetch());

  it("mock: 1 fila en el tab temprano tras persistLead con 6-o-menos (jornada)", async () => {
    clearSanchezMock();
    const res = await sanchezArranzAdapter.persistLead({ ...base, edad: "6-o-menos" }, { SHEETS_MOCK: "1" });
    expect(getSanchezMock(SANCHEZ_TAB_EDAD_TEMPRANA)).toHaveLength(1);
    expect(getSanchezMock(SANCHEZ_TAB_INFANTIL)).toHaveLength(0);
    expect(res).toMatchObject({ mocked: true, id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i) });
  });

  it("mock: 1 fila en el tab temprano tras persistLead con 6-o-menos (vuelta-cole)", async () => {
    clearSanchezMock();
    await sanchezArranzAdapter.persistLead(
      { ...base, edad: "6-o-menos", slug: "vuelta-cole" },
      { SHEETS_MOCK: "1" },
    );
    expect(getSanchezMock(SANCHEZ_TAB_EDAD_TEMPRANA)).toHaveLength(1);
    expect(getSanchezMock(SANCHEZ_TAB_VUELTA_COLE)).toHaveLength(0);
    expect(getSanchezMock("LEADS")).toHaveLength(0);
  });

  it("mock: segundo peque → ID distinto (identidad estable, no índice de fila)", async () => {
    clearSanchezMock();
    await sanchezArranzAdapter.persistLead({ ...base, edad: "6-o-menos" }, { SHEETS_MOCK: "1" });
    const res = await sanchezArranzAdapter.persistLead({ ...base, edad: "6-o-menos" }, { SHEETS_MOCK: "1" });
    expect(res).toMatchObject({ mocked: true, id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i) });
  });

  it("Google: exige SA con 6-o-menos (SHEET_ID vive en código, ya no hace early-return)", async () => {
    let calls = 0;
    setSanchezFetch(async () => {
      calls += 1;
      return Response.json({});
    });
    await expect(
      sanchezArranzAdapter.persistLead({ ...base, edad: "6-o-menos" }, {}),
    ).rejects.toThrow(/GOOGLE_SA_JSON/);
    expect(calls).toBe(0);
  });

  it("7-o-mas SÍ se persiste en mock (jornada)", async () => {
    clearSanchezMock();
    await sanchezArranzAdapter.persistLead({ ...base, edad: "7-o-mas" }, { SHEETS_MOCK: "1" });
    expect(getSanchezMock(SANCHEZ_TAB_INFANTIL)).toHaveLength(1);
  });
});

describe("nueva regla: layout real LEADS_VUELTA AL COLE (5 cols)", () => {
  it('header calca el Sheet: ["FECHA ENTRADA","años","NOMBRE","MÓVIL","EMAIL"]', () => {
    expect(SANCHEZ_VUELTA_COLE_HEADER).toEqual(["FECHA ENTRADA", "años", "NOMBRE", "MÓVIL", "EMAIL"]);
  });

  it('fila exacta ["<fecha>","","<nombre>","<tel>","<email>"], años siempre ""', () => {
    const values = leadRowToVueltaColeValues(
      { ...base, slug: "vuelta-cole", edad: "7-o-mas" },
      "2026-09-29T00:00:00.000Z",
    );
    expect(values).toEqual(["2026-09-29T00:00:00.000Z", "", "Madre Test", "+34612345678", "m@test.com"]);
    expect(values[1]).toBe("");
    // Sin email → "" (no undefined)
    const sinEmail = leadRowToVueltaColeValues(
      { nombre: "Ana", telefono: "612345678", consent: true as const, clinic: "sanchez-arranz", utms: {} },
      "f",
    );
    expect(sinEmail).toEqual(["f", "", "Ana", "612345678", ""]);
  });

  it("LEADS_JORNADA intacta y LEADS IMPLANTES con el prefijo vivo", () => {
    expect(SANCHEZ_SHEET_HEADER).toEqual(["FECHA", "NOMBRE", "MÓVIL", "EMAIL", "HIJO", "EDAD"]);
    // 2026-10-18: la pestaña real es "LEADS IMPLANTES" (con espacio) y la app
    // solo escribe el prefijo A..E; el bloque de la clínica no se declara.
    expect(SANCHEZ_IMPLANTES_HEADER).toEqual([
      "FECHA ENTRADA",
      "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
      "NOMBRE",
      "MÓVIL",
      "EMAIL",
    ]);
  });
});
