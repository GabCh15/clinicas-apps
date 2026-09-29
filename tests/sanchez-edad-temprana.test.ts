import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SANCHEZ_EDAD_TEMPRANA_HEADER,
  SANCHEZ_TAB_EDAD_TEMPRANA,
  SANCHEZ_TAB_INFANTIL,
  SANCHEZ_TAB_VUELTA_COLE,
  clearSanchezMock,
  getSanchezMock,
  getSanchezMockNacimiento,
  leadRowToEdadTempranaValues,
  resetSanchezFetch,
  sanchezArranzAdapter,
  setSanchezFetch,
} from "../functions/api/adapters/sanchez-arranz";
import type { LeadRow } from "../functions/api/adapters/base";
import { clearRateLimit, handleLeadRequest } from "../functions/api/lead";
import {
  handlePequeCumpleRequest,
  parseEdadTempranaRange,
  parseFechaNacimiento,
} from "../functions/api/peque-cumple";

const jornadaPeque: LeadRow = {
  nombre: "Lucía Gil",
  telefono: "+34612345678",
  email: "lucia@example.com",
  hijo: "Hugo, 5 años",
  slug: "jornada-infantil",
  edad: "6-o-menos",
  consent: true,
  clinic: "sanchez-arranz",
  utms: {
    utm_source: "meta",
    utm_medium: "cpc",
    utm_campaign: "infantil",
    utm_content: "video1",
    utm_term: "peques",
  },
};

const vueltaPeque: LeadRow = {
  ...jornadaPeque,
  slug: "vuelta-cole",
  email: "m@test.com",
  nombre: "Madre Test",
};

async function makeSaJson(): Promise<string> {
  const kp = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const der = await crypto.subtle.exportKey("pkcs8", kp.privateKey);
  const b64 = Buffer.from(der).toString("base64");
  const pem = `-----BEGIN PRIVATE KEY-----\n${b64.match(/.{1,64}/g)!.join("\n")}\n-----END PRIVATE KEY-----\n`;
  return JSON.stringify({
    client_email: "test@proj.iam.gserviceaccount.com",
    private_key: pem,
  });
}

interface Call {
  url: string;
  init?: RequestInit;
}

/** Red mockeada: header vivo = esperado; append devuelve rango sintético propio. */
function mockSheets(syntheticRange: string) {
  const calls: Call[] = [];
  const bodies: Array<{ url: string; values: string[][] }> = [];
  const fn = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (url === "https://oauth2.googleapis.com/token") {
      return Response.json({ access_token: "tok-test", expires_in: 3600 });
    }
    if (url.includes("/values/") && (init?.method ?? "GET") === "GET") {
      return Response.json({ values: [SANCHEZ_EDAD_TEMPRANA_HEADER] });
    }
    if ((init?.method ?? "GET") === "PUT") return Response.json({});
    if (url.includes(":append")) {
      try {
        const parsed = JSON.parse(String(init?.body)) as { values: string[][] };
        bodies.push({ url, values: parsed.values });
      } catch {
        // ignore
      }
      return Response.json({ updates: { updatedRange: syntheticRange } });
    }
    return Response.json({});
  };
  setSanchezFetch(fn);
  return { calls, bodies };
}

describe("edad temprana: header y mapper", () => {
  it("header exacto de 12 columnas en orden", () => {
    expect(SANCHEZ_TAB_EDAD_TEMPRANA).toBe("LEADS_EDAD_TEMPRANA");
    expect(SANCHEZ_EDAD_TEMPRANA_HEADER).toEqual([
      "FECHA ENTRADA",
      "NOMBRE",
      "MÓVIL",
      "EMAIL",
      "SLUG",
      "CONSULTA",
      "FECHA NACIMIENTO",
      "UTM_SOURCE",
      "UTM_MEDIUM",
      "UTM_CAMPAIGN",
      "UTM_CONTENT",
      "UTM_TERM",
    ]);
  });

  it("mapper: 12 valores en orden, FECHA NACIMIENTO vacía al crear, UTMs de row.utms", () => {
    expect(leadRowToEdadTempranaValues(jornadaPeque, "2026-09-29T00:00:00.000Z")).toEqual([
      "2026-09-29T00:00:00.000Z",
      "Lucía Gil",
      "+34612345678",
      "lucia@example.com",
      "jornada-infantil",
      "",
      "",
      "meta",
      "cpc",
      "infantil",
      "video1",
      "peques",
    ]);
  });

  it("mapper: opcionales ausentes → ''", () => {
    const minimal: LeadRow = {
      nombre: "A",
      telefono: "612345678",
      consent: true,
      clinic: "sanchez-arranz",
      utms: {},
    };
    const values = leadRowToEdadTempranaValues(minimal, "f");
    expect(values).toHaveLength(12);
    expect(values).toEqual(["f", "A", "612345678", "", "", "", "", "", "", "", "", ""]);
  });
});

describe("edad temprana: persistLead ≤6 jornada", () => {
  afterEach(() => resetSanchezFetch());

  it("mock: 1 fila en LEADS_EDAD_TEMPRANA y ninguna en familia/bruta, con rango estable", async () => {
    clearSanchezMock();
    const res = await sanchezArranzAdapter.persistLead(jornadaPeque, { SHEETS_MOCK: "1" });
    expect(getSanchezMock(SANCHEZ_TAB_EDAD_TEMPRANA)).toHaveLength(1);
    expect(getSanchezMock(SANCHEZ_TAB_INFANTIL)).toHaveLength(0);
    expect(getSanchezMock("LEADS")).toHaveLength(0);
    expect(res).toEqual({ mocked: true, range: "LEADS_EDAD_TEMPRANA!A2:L2" });
  });

  it("Google: 1 solo append al tab temprano y retorna el updatedRange", async () => {
    const sa = await makeSaJson();
    const { calls, bodies } = mockSheets("LEADS_EDAD_TEMPRANA!A7:L7");
    const res = await sanchezArranzAdapter.persistLead(jornadaPeque, {
      SHEET_ID_SANCHEZ_ARRANZ: "sheet-1",
      GOOGLE_SA_JSON: sa,
    });
    const appends = calls.filter((c) => c.url.includes(":append"));
    expect(appends).toHaveLength(1);
    expect(appends[0].url.includes(encodeURIComponent(SANCHEZ_TAB_EDAD_TEMPRANA))).toBe(true);
    expect(bodies).toHaveLength(1);
    const fecha = bodies[0].values[0][0];
    expect(bodies[0].values[0]).toEqual(leadRowToEdadTempranaValues(jornadaPeque, fecha));
    expect(res).toEqual({ range: "LEADS_EDAD_TEMPRANA!A7:L7" });
  });
});

describe("edad temprana: persistLead ≤6 vuelta-cole igual", () => {
  afterEach(() => resetSanchezFetch());

  it("mock: vuelta-cole ≤6 también va SOLO al tab temprano", async () => {
    clearSanchezMock();
    const res = await sanchezArranzAdapter.persistLead(vueltaPeque, { SHEETS_MOCK: "1" });
    expect(getSanchezMock(SANCHEZ_TAB_EDAD_TEMPRANA)).toHaveLength(1);
    expect(getSanchezMock(SANCHEZ_TAB_VUELTA_COLE)).toHaveLength(0);
    expect(getSanchezMock("LEADS")).toHaveLength(0);
    expect(res).toEqual({ mocked: true, range: "LEADS_EDAD_TEMPRANA!A2:L2" });
  });

  it("Google: vuelta-cole ≤6 hace 1 solo append al tab temprano", async () => {
    const sa = await makeSaJson();
    const { calls } = mockSheets("LEADS_EDAD_TEMPRANA!A9:L9");
    const res = await sanchezArranzAdapter.persistLead(vueltaPeque, {
      SHEET_ID_SANCHEZ_ARRANZ: "sheet-1",
      GOOGLE_SA_JSON: sa,
    });
    const appends = calls.filter((c) => c.url.includes(":append"));
    expect(appends).toHaveLength(1);
    expect(appends[0].url.includes(encodeURIComponent(SANCHEZ_TAB_EDAD_TEMPRANA))).toBe(true);
    expect(res).toEqual({ range: "LEADS_EDAD_TEMPRANA!A9:L9" });
  });
});

describe("edad temprana: redirect de peques con ?r=", () => {
  it("cualquier slug ≤6 con rango → /gracias-vuelta-peques?r=<range-urlencoded>", async () => {
    clearRateLimit();
    const range = "LEADS_EDAD_TEMPRANA!A7:L7";
    const res = await handleLeadRequest(
      {
        clinic: "sanchez-arranz",
        nombre: "Lucía Gil",
        telefono: "612345678",
        email: "lucia@example.com",
        hijo: "Hugo, 5 años",
        slug: "jornada-infantil",
        edad: "6-o-menos",
        consent: true,
        utms: {},
      },
      {},
      { persistLead: vi.fn().mockResolvedValue({ range }) },
      { ip: "10.9.0.1" },
    );
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, redirect: `/gracias-vuelta-peques?r=${encodeURIComponent(range)}` });
  });

  it("vuelta-cole ≤6 con rango → /gracias-vuelta-peques?r=<range-urlencoded>", async () => {
    clearRateLimit();
    const range = "LEADS_EDAD_TEMPRANA!A9:L9";
    const res = await handleLeadRequest(
      {
        clinic: "sanchez-arranz",
        nombre: "Madre Test",
        telefono: "612345678",
        email: "m@test.com",
        slug: "vuelta-cole",
        edad: "6-o-menos",
        consent: true,
        utms: {},
      },
      {},
      { persistLead: vi.fn().mockResolvedValue({ range }) },
      { ip: "10.9.0.2" },
    );
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, redirect: `/gracias-vuelta-peques?r=${encodeURIComponent(range)}` });
  });

  it("defensivo: sin rango del adapter → redirect sin ?r=", async () => {
    clearRateLimit();
    const res = await handleLeadRequest(
      {
        clinic: "sanchez-arranz",
        nombre: "Lucía Gil",
        telefono: "612345678",
        email: "lucia@example.com",
        edad: "6-o-menos",
        consent: true,
        utms: {},
      },
      {},
      { persistLead: vi.fn().mockResolvedValue(undefined) },
      { ip: "10.9.0.3" },
    );
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, redirect: "/gracias-vuelta-peques" });
  });

  it("7-o-mas intacto: sin ?r= aunque el adapter devuelva rango", async () => {
    clearRateLimit();
    const res = await handleLeadRequest(
      {
        clinic: "sanchez-arranz",
        nombre: "Lucía Gil",
        telefono: "612345678",
        email: "lucia@example.com",
        edad: "7-o-mas",
        consent: true,
        utms: {},
      },
      {},
      { persistLead: vi.fn().mockResolvedValue({ range: "LEADS_EDAD_TEMPRANA!A7:L7" }) },
      { ip: "10.9.0.4" },
    );
    expect(res.json).toEqual({ ok: true, redirect: "/gracias?lead_ok=1" });
  });
});

const HOY = new Date().toISOString().slice(0, 10);
const hace3anos = `${Number(HOY.slice(0, 4)) - 3}${HOY.slice(4)}`;
const manana = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
const hace8anos = `${Number(HOY.slice(0, 4)) - 8}${HOY.slice(4)}`;

describe("peque-cumple: validación", () => {
  it("rango válido del tab temprano → nº de fila; resto → null", () => {
    expect(parseEdadTempranaRange("LEADS_EDAD_TEMPRANA!A2:L2")).toBe(2);
    expect(parseEdadTempranaRange("LEADS_EDAD_TEMPRANA!A120:L120")).toBe(120);
    expect(parseEdadTempranaRange("LEADS!A2:L2")).toBeNull();
    expect(parseEdadTempranaRange("LEADS_JORNADA!A2:F2")).toBeNull();
    expect(parseEdadTempranaRange("LEADS_EDAD_TEMPRANA!A2:G2")).toBeNull();
    expect(parseEdadTempranaRange("LEADS_EDAD_TEMPRANA!A1:L1")).toBeNull();
    expect(parseEdadTempranaRange("LEADS_EDAD_TEMPRANA!A2:L3")).toBeNull();
    expect(parseEdadTempranaRange("")).toBeNull();
    expect(parseEdadTempranaRange(undefined)).toBeNull();
  });

  it("fecha ISO real → fecha; imposible o mal formato → null", () => {
    expect(parseFechaNacimiento(hace3anos)).toBe(hace3anos);
    expect(parseFechaNacimiento("2020-02-30")).toBeNull();
    expect(parseFechaNacimiento("2020-13-01")).toBeNull();
    expect(parseFechaNacimiento("31/12/2020")).toBeNull();
    expect(parseFechaNacimiento("2020-1-1")).toBeNull();
    expect(parseFechaNacimiento("")).toBeNull();
  });
});

describe("peque-cumple: endpoint", () => {
  afterEach(() => resetSanchezFetch());

  it("200 + PUT solo a la columna G de esa fila (mock fetch)", async () => {
    const sa = await makeSaJson();
    const puts: Array<{ url: string; body: unknown }> = [];
    setSanchezFetch(async (url: string, init?: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token") {
        return Response.json({ access_token: "tok-test", expires_in: 3600 });
      }
      if ((init?.method ?? "GET") === "PUT") {
        puts.push({ url, body: JSON.parse(String(init?.body)) });
        return Response.json({});
      }
      return Response.json({});
    });
    const res = await handlePequeCumpleRequest(
      { range: "LEADS_EDAD_TEMPRANA!A7:L7", fecha_nacimiento: hace3anos },
      { SHEET_ID_SANCHEZ_ARRANZ: "sheet-1", GOOGLE_SA_JSON: sa },
    );
    expect(res).toEqual({ status: 200, json: { ok: true } });
    expect(puts).toHaveLength(1);
    expect(decodeURIComponent(puts[0].url)).toContain("LEADS_EDAD_TEMPRANA!G7");
    expect(puts[0].body).toEqual({ values: [[hace3anos]] });
  });

  it("200 en mock (SHEETS_MOCK=1): guarda la fecha contra el rango", async () => {
    clearSanchezMock();
    const persisted = await sanchezArranzAdapter.persistLead(jornadaPeque, { SHEETS_MOCK: "1" });
    const range =
      typeof persisted === "object" && persisted !== null && typeof persisted.range === "string"
        ? persisted.range
        : "";
    expect(range).toMatch(/^LEADS_EDAD_TEMPRANA!A\d+:L\d+$/);
    const res = await handlePequeCumpleRequest(
      { range, fecha_nacimiento: hace3anos },
      { SHEETS_MOCK: "1" },
    );
    expect(res).toEqual({ status: 200, json: { ok: true } });
    expect(getSanchezMockNacimiento(range)).toBe(hace3anos);
  });

  it("400 fecha futura", async () => {
    const res = await handlePequeCumpleRequest(
      { range: "LEADS_EDAD_TEMPRANA!A7:L7", fecha_nacimiento: manana },
      { SHEETS_MOCK: "1" },
    );
    expect(res.status).toBe(400);
    expect(res.json).toEqual({ ok: false, error: "fecha_nacimiento_futura" });
  });

  it("400 fecha más vieja de 7 años", async () => {
    const res = await handlePequeCumpleRequest(
      { range: "LEADS_EDAD_TEMPRANA!A7:L7", fecha_nacimiento: hace8anos },
      { SHEETS_MOCK: "1" },
    );
    expect(res.status).toBe(400);
    expect(res.json).toEqual({ ok: false, error: "fecha_nacimiento_muy_antigua" });
  });

  it("400 mal formato de fecha", async () => {
    for (const fecha_nacimiento of ["31/12/2020", "2026-02-30", "", undefined]) {
      const res = await handlePequeCumpleRequest(
        { range: "LEADS_EDAD_TEMPRANA!A7:L7", fecha_nacimiento },
        { SHEETS_MOCK: "1" },
      );
      expect(res.status).toBe(400);
      expect(res.json).toEqual({ ok: false, error: "invalid_fecha_nacimiento" });
    }
  });

  it("400 rango ajeno (otro tab, columnas distintas o fila 1)", async () => {
    for (const range of [
      "LEADS!A2:L2",
      "LEADS_JORNADA!A2:F2",
      "LEADS_EDAD_TEMPRANA!A2:G2",
      "LEADS_EDAD_TEMPRANA!A1:L1",
      "LEADS_EDAD_TEMPRANA!A2:L3",
      "",
      undefined,
    ]) {
      const res = await handlePequeCumpleRequest(
        { range, fecha_nacimiento: hace3anos },
        { SHEETS_MOCK: "1" },
      );
      expect(res.status).toBe(400);
      expect(res.json).toEqual({ ok: false, error: "invalid_range" });
    }
  });
});
