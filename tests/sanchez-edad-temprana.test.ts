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
  newEdadTempranaId,
  resetSanchezFetch,
  sanchezArranzAdapter,
  setSanchezFetch,
} from "../functions/api/adapters/sanchez-arranz";
import type { LeadRow } from "../functions/api/adapters/base";
import { clearRateLimit, handleLeadRequest } from "../functions/api/lead";
import {
  handlePequeCumpleRequest,
  parseEdadTempranaId,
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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

/** Red mockeada: header vivo = esperado; append ok sin rango sintético. */
function mockSheets() {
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
      return Response.json({ updates: { updatedRange: "'DATA - LEADS_EDAD_TEMPRANA'!A7:M7" } });
    }
    return Response.json({});
  };
  setSanchezFetch(fn);
  return { calls, bodies };
}

describe("edad temprana: header y mapper", () => {
  it("header exacto de 13 columnas, ID primera", () => {
    expect(SANCHEZ_TAB_EDAD_TEMPRANA).toBe("DATA - LEADS_EDAD_TEMPRANA");
    expect(SANCHEZ_EDAD_TEMPRANA_HEADER).toEqual([
      "ID",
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

  it("newEdadTempranaId: UUID pelado", () => {
    expect(newEdadTempranaId()).toMatch(UUID_RE);
    expect(newEdadTempranaId()).not.toBe(newEdadTempranaId());
  });

  it("mapper: 13 valores en orden, ID primero y FECHA NACIMIENTO vacía al crear", () => {
    const values = leadRowToEdadTempranaValues(jornadaPeque, "2026-09-29T00:00:00.000Z", "ET-id-1");
    expect(values).toEqual([
      "ET-id-1",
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

  it("mapper: sin ID explícito genera un UUID", () => {
    const values = leadRowToEdadTempranaValues(jornadaPeque, "f");
    expect(values).toHaveLength(13);
    expect(values[0]).toMatch(UUID_RE);
  });

  it("mapper: opcionales ausentes → ''", () => {
    const minimal: LeadRow = {
      nombre: "A",
      telefono: "612345678",
      consent: true,
      clinic: "sanchez-arranz",
      utms: {},
    };
    const values = leadRowToEdadTempranaValues(minimal, "f", "ET-id-2");
    expect(values).toHaveLength(13);
    expect(values).toEqual(["ET-id-2", "f", "A", "612345678", "", "", "", "", "", "", "", "", ""]);
  });
});

describe("edad temprana: persistLead ≤6 jornada", () => {
  afterEach(() => resetSanchezFetch());

  it("mock: 1 fila en LEADS_EDAD_TEMPRANA y ninguna en familia/bruta, con ID estable", async () => {
    clearSanchezMock();
    const res = await sanchezArranzAdapter.persistLead(jornadaPeque, { SHEETS_MOCK: "1" });
    expect(getSanchezMock(SANCHEZ_TAB_EDAD_TEMPRANA)).toHaveLength(1);
    expect(getSanchezMock(SANCHEZ_TAB_INFANTIL)).toHaveLength(0);
    expect(getSanchezMock("LEADS")).toHaveLength(0);
    expect(res).toMatchObject({ mocked: true });
    const id = (res as { id: string }).id;
    expect(id).toMatch(UUID_RE);
    // La fila mock porta el ID (el endpoint de cumple la resuelve por él).
    expect(getSanchezMock(SANCHEZ_TAB_EDAD_TEMPRANA)[0].lead_id).toBe(id);
  });

  it("mock: dos peques → IDs distintos", async () => {
    clearSanchezMock();
    const r1 = await sanchezArranzAdapter.persistLead(jornadaPeque, { SHEETS_MOCK: "1" });
    const r2 = await sanchezArranzAdapter.persistLead(jornadaPeque, { SHEETS_MOCK: "1" });
    const id1 = (r1 as { id: string }).id;
    const id2 = (r2 as { id: string }).id;
    expect(id1).toMatch(UUID_RE);
    expect(id2).toMatch(UUID_RE);
    expect(id1).not.toBe(id2);
  });

  it("Google: 1 solo append al tab temprano y retorna el ID appendeado", async () => {
    const sa = await makeSaJson();
    const { calls, bodies } = mockSheets();
    const res = await sanchezArranzAdapter.persistLead(jornadaPeque, {
      SHEET_ID_SANCHEZ_ARRANZ: "sheet-1",
      GOOGLE_SA_JSON: sa,
    });
    const appends = calls.filter((c) => c.url.includes(":append"));
    expect(appends).toHaveLength(1);
    expect(appends[0].url.includes(encodeURIComponent(SANCHEZ_TAB_EDAD_TEMPRANA))).toBe(true);
    expect(bodies).toHaveLength(1);
    const id = (res as { id: string }).id;
    expect(id).toMatch(UUID_RE);
    // El ID retornado es el mismo que viaja en la col A de la fila.
    expect(bodies[0].values[0][0]).toBe(id);
    const fecha = bodies[0].values[0][1];
    expect(bodies[0].values[0]).toEqual(leadRowToEdadTempranaValues(jornadaPeque, fecha, id));
  });
});

describe("edad temprana: persistLead ≤6 vuelta-cole igual", () => {
  afterEach(() => resetSanchezFetch());

  it("mock: vuelta-cole ≤6 también va SOLO al tab temprano, con ID", async () => {
    clearSanchezMock();
    const res = await sanchezArranzAdapter.persistLead(vueltaPeque, { SHEETS_MOCK: "1" });
    expect(getSanchezMock(SANCHEZ_TAB_EDAD_TEMPRANA)).toHaveLength(1);
    expect(getSanchezMock(SANCHEZ_TAB_VUELTA_COLE)).toHaveLength(0);
    expect(getSanchezMock("LEADS")).toHaveLength(0);
    expect((res as { id: string }).id).toMatch(UUID_RE);
  });

  it("Google: vuelta-cole ≤6 hace 1 solo append al tab temprano", async () => {
    const sa = await makeSaJson();
    const { calls } = mockSheets();
    const res = await sanchezArranzAdapter.persistLead(vueltaPeque, {
      SHEET_ID_SANCHEZ_ARRANZ: "sheet-1",
      GOOGLE_SA_JSON: sa,
    });
    const appends = calls.filter((c) => c.url.includes(":append"));
    expect(appends).toHaveLength(1);
    expect(appends[0].url.includes(encodeURIComponent(SANCHEZ_TAB_EDAD_TEMPRANA))).toBe(true);
    expect((res as { id: string }).id).toMatch(UUID_RE);
  });
});

describe("edad temprana: redirect de peques con ?id=", () => {
  it("cualquier slug ≤6 con ID → /gracias-vuelta-peques?id=<id>", async () => {
    clearRateLimit();
    const id = "11111111-1111-4111-8111-111111111111";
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
      { persistLead: vi.fn().mockResolvedValue({ id }) },
      { ip: "10.9.0.1" },
    );
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, redirect: `/gracias-vuelta-peques?id=${id}`, lead_id: id });
  });

  it("vuelta-cole ≤6 con ID → /gracias-vuelta-peques?id=<id>", async () => {
    clearRateLimit();
    const id = "22222222-2222-4222-8222-222222222222";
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
      { persistLead: vi.fn().mockResolvedValue({ id }) },
      { ip: "10.9.0.2" },
    );
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, redirect: `/gracias-vuelta-peques?id=${id}`, lead_id: id });
  });

  it("defensivo: sin ID del adapter → redirect sin ?id=", async () => {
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

  it("7-o-mas intacto: sin ?id= aunque el adapter devuelva ID", async () => {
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
      { persistLead: vi.fn().mockResolvedValue({ id: "33333333-3333-4333-8333-333333333333" }) },
      { ip: "10.9.0.4" },
    );
    expect(res.json).toEqual({
      ok: true,
      redirect: "/gracias?lead_ok=1",
      lead_id: "33333333-3333-4333-8333-333333333333",
    });
  });
});

const HOY = new Date().toISOString().slice(0, 10);
const hace3anos = `${Number(HOY.slice(0, 4)) - 3}${HOY.slice(4)}`;
const manana = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
const hace8anos = `${Number(HOY.slice(0, 4)) - 8}${HOY.slice(4)}`;
const ID_OK = "11111111-1111-4111-8111-111111111111";
const ID_OTRO = "22222222-2222-4222-8222-222222222222";

describe("peque-cumple: validación", () => {
  it("ID UUID → ID; resto → null", () => {
    expect(parseEdadTempranaId(ID_OK)).toBe(ID_OK);
    expect(parseEdadTempranaId("  11111111-1111-4111-8111-111111111111  ")).toBe(ID_OK);
    expect(parseEdadTempranaId("LEADS_EDAD_TEMPRANA!A2:L2")).toBeNull();
    expect(parseEdadTempranaId("no-es-uuid")).toBeNull();
    expect(parseEdadTempranaId("ET-")).toBeNull();
    expect(parseEdadTempranaId("")).toBeNull();
    expect(parseEdadTempranaId(undefined)).toBeNull();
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

  it("200 + PUT solo a la columna H de la fila del ID (mock fetch)", async () => {
    const sa = await makeSaJson();
    const puts: Array<{ url: string; body: unknown }> = [];
    const gets: string[] = [];
    setSanchezFetch(async (url: string, init?: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token") {
        return Response.json({ access_token: "tok-test", expires_in: 3600 });
      }
      if ((init?.method ?? "GET") === "GET") {
        gets.push(decodeURIComponent(url));
        const decoded = decodeURIComponent(url);
        // Fila 1 = header vivo (columnas por nombre); columna ID resuelta:
        // header + fila 2 con el ID buscado.
        // a1Tab() entrecomilla el tab ('DATA - ...'!1:1): matchea por sufijo.
        if (decoded.includes("!1:1")) {
          return Response.json({ values: [SANCHEZ_EDAD_TEMPRANA_HEADER] });
        }
        return Response.json({ values: [["ID"], [ID_OK]] });
      }
      if ((init?.method ?? "GET") === "PUT") {
        puts.push({ url, body: JSON.parse(String(init?.body)) });
        return Response.json({});
      }
      return Response.json({});
    });
    const res = await handlePequeCumpleRequest(
      { id: ID_OK, fecha_nacimiento: hace3anos },
      { SHEET_ID_SANCHEZ_ARRANZ: "sheet-1", GOOGLE_SA_JSON: sa },
    );
    expect(res).toEqual({ status: 200, json: { ok: true } });
    // Búsqueda por ID exacto en la columna resuelta por nombre
    // (fila 1 = header, no tocar).
    expect(gets.some((u) => u.includes("!A:A"))).toBe(true);
    expect(puts).toHaveLength(1);
    expect(decodeURIComponent(puts[0].url)).toContain("!H2");
    expect(puts[0].body).toEqual({ values: [[hace3anos]] });
  });

  it("200 en mock (SHEETS_MOCK=1): guarda la fecha contra el ID persistido", async () => {
    clearSanchezMock();
    const persisted = await sanchezArranzAdapter.persistLead(jornadaPeque, { SHEETS_MOCK: "1" });
    const id = (persisted as { id: string }).id;
    expect(id).toMatch(UUID_RE);
    const res = await handlePequeCumpleRequest(
      { id, fecha_nacimiento: hace3anos },
      { SHEETS_MOCK: "1" },
    );
    expect(res).toEqual({ status: 200, json: { ok: true } });
    expect(getSanchezMockNacimiento(id)).toBe(hace3anos);
  });

  it("400 fecha futura", async () => {
    const res = await handlePequeCumpleRequest(
      { id: ID_OK, fecha_nacimiento: manana },
      { SHEETS_MOCK: "1" },
    );
    expect(res.status).toBe(400);
    expect(res.json).toEqual({ ok: false, error: "fecha_nacimiento_futura" });
  });

  it("400 fecha más vieja de 7 años", async () => {
    const res = await handlePequeCumpleRequest(
      { id: ID_OK, fecha_nacimiento: hace8anos },
      { SHEETS_MOCK: "1" },
    );
    expect(res.status).toBe(400);
    expect(res.json).toEqual({ ok: false, error: "fecha_nacimiento_muy_antigua" });
  });

  it("400 mal formato de fecha", async () => {
    for (const fecha_nacimiento of ["31/12/2020", "2026-02-30", "", undefined]) {
      const res = await handlePequeCumpleRequest(
        { id: ID_OK, fecha_nacimiento },
        { SHEETS_MOCK: "1" },
      );
      expect(res.status).toBe(400);
      expect(res.json).toEqual({ ok: false, error: "invalid_fecha_nacimiento" });
    }
  });

  it("400 ID malformado (incluye el rango viejo) → invalid_id", async () => {
    for (const id of [
      "LEADS_EDAD_TEMPRANA!A2:L2",
      "no-es-uuid",
      "ET-",
      "",
      undefined,
    ]) {
      const res = await handlePequeCumpleRequest(
        { id, fecha_nacimiento: hace3anos },
        { SHEETS_MOCK: "1" },
      );
      expect(res.status).toBe(400);
      expect(res.json).toEqual({ ok: false, error: "invalid_id" });
    }
  });

  it("400 ID bien formado pero inexistente → invalid_id", async () => {
    clearSanchezMock();
    const res = await handlePequeCumpleRequest(
      { id: ID_OTRO, fecha_nacimiento: hace3anos },
      { SHEETS_MOCK: "1" },
    );
    expect(res.status).toBe(400);
    expect(res.json).toEqual({ ok: false, error: "invalid_id" });
  });

  it("header reordenado (ID en C, FECHA NACIMIENTO en B) → 200 y PUT a la celda por nombre", async () => {
    const sa = await makeSaJson();
    const puts: Array<{ url: string; body: unknown }> = [];
    const gets: string[] = [];
    const reordered = ["NOMBRE", "FECHA NACIMIENTO", "ID", "MÓVIL", "EMAIL"];
    setSanchezFetch(async (url: string, init?: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token") {
        return Response.json({ access_token: "tok-test", expires_in: 3600 });
      }
      if ((init?.method ?? "GET") === "GET") {
        const decoded = decodeURIComponent(url);
        gets.push(decoded);
        // a1Tab() entrecomilla el tab ('DATA - ...'!1:1): matchea por sufijo.
        if (decoded.includes("!1:1")) {
          return Response.json({ values: [reordered] });
        }
        // Columna ID resuelta (C): header + fila 2 con el ID buscado.
        return Response.json({ values: [["ID"], [ID_OK]] });
      }
      if ((init?.method ?? "GET") === "PUT") {
        puts.push({ url, body: JSON.parse(String(init?.body)) });
        return Response.json({});
      }
      return Response.json({});
    });
    const res = await handlePequeCumpleRequest(
      { id: ID_OK, fecha_nacimiento: hace3anos },
      { SHEET_ID_SANCHEZ_ARRANZ: "sheet-1", GOOGLE_SA_JSON: sa },
    );
    expect(res).toEqual({ status: 200, json: { ok: true } });
    // ID resuelto en C (no en A) y FECHA NACIMIENTO en B (no en H).
    expect(gets.some((u) => u.includes("!C:C"))).toBe(true);
    expect(puts).toHaveLength(1);
    expect(decodeURIComponent(puts[0].url)).toContain("!B2");
    expect(puts[0].body).toEqual({ values: [[hace3anos]] });
  });

  it("header sin FECHA NACIMIENTO → 502 sheets_header_mismatch (sin PUT)", async () => {
    const sa = await makeSaJson();
    let puts = 0;
    setSanchezFetch(async (url: string, init?: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token") {
        return Response.json({ access_token: "tok-test", expires_in: 3600 });
      }
      if ((init?.method ?? "GET") === "GET") {
        return Response.json({ values: [["ID", "NOMBRE", "MÓVIL"]] });
      }
      if ((init?.method ?? "GET") === "PUT") {
        puts++;
        return Response.json({});
      }
      return Response.json({});
    });
    const res = await handlePequeCumpleRequest(
      { id: ID_OK, fecha_nacimiento: hace3anos },
      { SHEET_ID_SANCHEZ_ARRANZ: "sheet-1", GOOGLE_SA_JSON: sa },
    );
    expect(res.status).toBe(502);
    expect(res.json).toEqual({ ok: false, error: "sheets_header_mismatch:missing FECHA NACIMIENTO" });
    expect(puts).toBe(0);
  });

  it("header sin ID → 502 sheets_header_mismatch (sin PUT)", async () => {
    const sa = await makeSaJson();
    let puts = 0;
    setSanchezFetch(async (url: string, init?: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token") {
        return Response.json({ access_token: "tok-test", expires_in: 3600 });
      }
      if ((init?.method ?? "GET") === "GET") {
        return Response.json({ values: [["NOMBRE", "FECHA NACIMIENTO", "MÓVIL"]] });
      }
      if ((init?.method ?? "GET") === "PUT") {
        puts++;
        return Response.json({});
      }
      return Response.json({});
    });
    const res = await handlePequeCumpleRequest(
      { id: ID_OK, fecha_nacimiento: hace3anos },
      { SHEET_ID_SANCHEZ_ARRANZ: "sheet-1", GOOGLE_SA_JSON: sa },
    );
    expect(res.status).toBe(502);
    expect(res.json).toEqual({ ok: false, error: "sheets_header_mismatch:missing ID" });
    expect(puts).toBe(0);
  });

  it("400 ID bien formado pero ausente en el Sheet real → invalid_id", async () => {
    const sa = await makeSaJson();
    setSanchezFetch(async (url: string, init?: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token") {
        return Response.json({ access_token: "tok-test", expires_in: 3600 });
      }
      if ((init?.method ?? "GET") === "GET") {
        const decoded = decodeURIComponent(url);
        // a1Tab() entrecomilla el tab ('DATA - ...'!1:1): matchea por sufijo.
        if (decoded.includes("!1:1")) {
          return Response.json({ values: [SANCHEZ_EDAD_TEMPRANA_HEADER] });
        }
        // Columna ID resuelta sin el ID buscado.
        return Response.json({ values: [["ID"], [ID_OK]] });
      }
      return Response.json({});
    });
    const res = await handlePequeCumpleRequest(
      { id: ID_OTRO, fecha_nacimiento: hace3anos },
      { SHEET_ID_SANCHEZ_ARRANZ: "sheet-1", GOOGLE_SA_JSON: sa },
    );
    expect(res.status).toBe(400);
    expect(res.json).toEqual({ ok: false, error: "invalid_id" });
  });
});
