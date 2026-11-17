import { afterEach, describe, expect, it } from "vitest";
import {
  SANCHEZ_IMPLANTES_HEADER,
  SANCHEZ_RAW_HEADER,
  SANCHEZ_RAW_TAB,
  SANCHEZ_SHEET_HEADER,
  SANCHEZ_TAB_EDAD_TEMPRANA,
  SANCHEZ_EDAD_TEMPRANA_HEADER,
  SANCHEZ_TAB_IMPLANTES,
  SANCHEZ_TAB_INFANTIL,
  SANCHEZ_TAB_VUELTA_COLE,
  SANCHEZ_VUELTA_COLE_HEADER,
  clearSanchezMock,
  getSanchezMock,
  leadRowToImplantesValues,
  leadRowToRawValues,
  leadRowToSanchezValues,
  resetSanchezFetch,
  sanchezArranzAdapter,
  setSanchezFetch,
} from "../functions/api/adapters/sanchez-arranz";
import type { LeadRow } from "../functions/api/adapters/base";

const fullRow: LeadRow = {
  nombre: "Ana Ruiz",
  telefono: "+34612345678",
  email: "ana@example.com",
  slug: "lp-a2",
  consulta: "Implante unitario",
  documento: "DNI",
  consent: true,
  clinic: "sanchez-arranz",
  utms: {
    utm_source: "meta",
    utm_medium: "cpc",
    utm_campaign: "implantes",
    utm_content: "video1",
    utm_term: "sonrisa",
  },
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

function mockFetch(opts: { failAppendIndex?: number } = {}) {
  const calls: Call[] = [];
  const bodies: Array<{ url: string; values: string[][] }> = [];
  let appendCount = 0;
  const fn = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (url === "https://oauth2.googleapis.com/token") {
      return Response.json({ access_token: "tok-test", expires_in: 3600 });
    }
    if (url.includes("/values/") && (init?.method ?? "GET") === "GET") {
      // Header ya existe e idéntico al esperado por tab (sin PUT): el
      // mapeo por nombre cae en el path posicional intacto. Fixture
      // realista por tab — un header vivo de 1 columna dispararía la
      // extensión por nombre (comportamiento nuevo, no este caso).
      const range = decodeURIComponent(url.split("/values/")[1] ?? "");
      // a1Tab() entrecomilla ('TAB'!...): pelar comillas para comparar.
      const tab = range.split("!")[0].replace(/^'|'$/g, "");
      const live =
        tab === SANCHEZ_TAB_IMPLANTES
          ? SANCHEZ_IMPLANTES_HEADER
          : tab === SANCHEZ_TAB_INFANTIL
            ? SANCHEZ_SHEET_HEADER
            : tab === SANCHEZ_TAB_VUELTA_COLE
              ? SANCHEZ_VUELTA_COLE_HEADER
              : tab === SANCHEZ_TAB_EDAD_TEMPRANA
                ? SANCHEZ_EDAD_TEMPRANA_HEADER
                : tab === SANCHEZ_RAW_TAB
                  ? SANCHEZ_RAW_HEADER
                  : SANCHEZ_SHEET_HEADER; // CUSTOM_TAB override: valores en orden jornada
      return Response.json({ values: [live] });
    }
    if ((init?.method ?? "GET") === "PUT") return Response.json({});
    if (url.includes(":append")) {
      appendCount += 1;
      if (opts.failAppendIndex === appendCount) {
        return new Response("no", { status: 403 });
      }
      try {
        const parsed = JSON.parse(String(init?.body)) as { values: string[][] };
        bodies.push({ url, values: parsed.values });
      } catch {
        // ignore
      }
      return Response.json({ updates: { updatedRange: "X!A2:L2" } });
    }
    return Response.json({});
  };
  setSanchezFetch(fn);
  return { calls, bodies, appendCount: () => appendCount };
}

describe("sanchez LEADS bruta (RED)", () => {
  afterEach(() => resetSanchezFetch());

  it("header bruta: 12 columnas en orden exacto del Sheet", () => {
    expect(SANCHEZ_RAW_TAB).toBe("LEADS");
    expect(SANCHEZ_RAW_HEADER).toEqual([
      "FECHA ENTRADA",
      "NOMBRE",
      "MÓVIL",
      "EMAIL",
      "SLUG",
      "CONSULTA",
      "DOCUMENTO",
      "UTM_SOURCE",
      "UTM_MEDIUM",
      "UTM_CAMPAIGN",
      "UTM_CONTENT",
      "UTM_TERM",
    ]);
  });

  it("leadRowToRawValues: orden exacto de 12 valores", () => {
    expect(leadRowToRawValues(fullRow, "2026-09-29T00:00:00.000Z")).toEqual([
      "2026-09-29T00:00:00.000Z",
      "Ana Ruiz",
      "+34612345678",
      "ana@example.com",
      "lp-a2",
      "Implante unitario",
      "DNI",
      "meta",
      "cpc",
      "implantes",
      "video1",
      "sonrisa",
    ]);
  });

  it("leadRowToRawValues: opcionales ausentes → ''", () => {
    const minimal: LeadRow = {
      nombre: "A",
      telefono: "612345678",
      consent: true,
      clinic: "sanchez-arranz",
      utms: {},
    };
    expect(leadRowToRawValues(minimal, "f")).toEqual([
      "f",
      "A",
      "612345678",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
    ]);
  });

  it("dual-write: 2 appends (familia + LEADS) con misma fecha ISO", async () => {
    const sa = await makeSaJson();
    const { calls, bodies } = mockFetch();
    await sanchezArranzAdapter.persistLead(fullRow, {
      SHEET_ID_SANCHEZ_ARRANZ: "sheet-1",
      GOOGLE_SA_JSON: sa,
    });
    const appends = calls.filter((c) => c.url.includes(":append"));
    expect(appends).toHaveLength(2);
    // Una va a la familia (implantes), otra al literal LEADS.
    expect(appends.some((c) => c.url.includes(encodeURIComponent(SANCHEZ_TAB_IMPLANTES)))).toBe(true);
    // a1Tab() entrecomilla: 'LEADS'!... → %27LEADS%27:append en la URL.
    expect(appends.some((c) => c.url.includes(`${encodeURIComponent("'LEADS'")}:append`))).toBe(true);
    expect(bodies).toHaveLength(2);
    const family = bodies.find((b) => b.values[0].length === SANCHEZ_IMPLANTES_HEADER.length);
    const raw = bodies.find((b) => b.values[0].length === 12);
    expect(family).toBeDefined();
    expect(raw).toBeDefined();
    // Familia intacta: mismos valores que hoy con la misma fecha.
    const fecha = raw!.values[0][0];
    expect(family!.values[0]).toEqual(leadRowToImplantesValues(fullRow, fecha));
    expect(raw!.values[0]).toEqual(leadRowToRawValues(fullRow, fecha));
  });

  it("dual-write infantil: familia jornada intacta + bruta", async () => {
    const sa = await makeSaJson();
    const { bodies } = mockFetch();
    const jornada: LeadRow = {
      nombre: "Lucía Gil",
      telefono: "+34612345678",
      email: "lucia@example.com",
      hijo: "Hugo, 6 años",
      edad: "7-o-mas",
      consent: true,
      clinic: "sanchez-arranz",
      utms: { utm_source: "meta" },
    };
    await sanchezArranzAdapter.persistLead(jornada, {
      SHEET_ID_SANCHEZ_ARRANZ: "sheet-1",
      GOOGLE_SA_JSON: sa,
    });
    expect(bodies).toHaveLength(2);
    const fecha = bodies.map((b) => b.values[0][0]);
    expect(fecha[0]).toBe(fecha[1]);
    const family = bodies.find((b) => b.values[0].length === 6);
    expect(family!.values[0]).toEqual(leadRowToSanchezValues(jornada, fecha[0]));
    expect(bodies.find((b) => b.url.includes(encodeURIComponent(SANCHEZ_TAB_INFANTIL)))).toBeDefined();
  });

  it("SHEET_TAB_SANCHEZ_ARRANZ override no afecta al tab LEADS", async () => {
    const sa = await makeSaJson();
    const { calls } = mockFetch();
    await sanchezArranzAdapter.persistLead(fullRow, {
      SHEET_ID_SANCHEZ_ARRANZ: "sheet-1",
      GOOGLE_SA_JSON: sa,
      SHEET_TAB_SANCHEZ_ARRANZ: "CUSTOM_TAB",
    });
    const appends = calls.filter((c) => c.url.includes(":append"));
    expect(appends).toHaveLength(2);
    expect(appends.some((c) => c.url.includes(encodeURIComponent("CUSTOM_TAB")))).toBe(false);
    // a1Tab() entrecomilla: 'LEADS'!... → %27LEADS%27:append en la URL.
    expect(appends.some((c) => c.url.includes(`${encodeURIComponent("'LEADS'")}:append`))).toBe(true);
  });

  it("6-o-menos escribe SOLO en LEADS_EDAD_TEMPRANA (ni familia ni LEADS)", async () => {
    const sa = await makeSaJson();
    const { calls, bodies } = mockFetch();
    const res = await sanchezArranzAdapter.persistLead({ ...fullRow, edad: "6-o-menos" }, {
      SHEET_ID_SANCHEZ_ARRANZ: "sheet-1",
      GOOGLE_SA_JSON: sa,
    });
    const appends = calls.filter((c) => c.url.includes(":append"));
    expect(appends).toHaveLength(1);
    expect(appends[0].url.includes(encodeURIComponent("LEADS_EDAD_TEMPRANA"))).toBe(true);
    expect(bodies).toHaveLength(1);
    expect(bodies[0].values[0]).toHaveLength(13);
    // Retorna el ID estable de la fila (?id= del redirect).
    expect(res).toMatchObject({ id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i) });
    expect(bodies[0].values[0][0]).toBe((res as { id: string }).id);
    // Mock en memoria: SOLO el tab temprano, ni familia ni LEADS.
    clearSanchezMock();
    const mockRes = await sanchezArranzAdapter.persistLead({ ...fullRow, edad: "6-o-menos" }, { SHEETS_MOCK: "1" });
    expect(getSanchezMock(SANCHEZ_TAB_IMPLANTES)).toHaveLength(0);
    expect(getSanchezMock("LEADS")).toHaveLength(0);
  });

  it("si falla la escritura bruta se propaga el error", async () => {
    const sa = await makeSaJson();
    mockFetch({ failAppendIndex: 2 });
    await expect(
      sanchezArranzAdapter.persistLead(fullRow, {
        SHEET_ID_SANCHEZ_ARRANZ: "sheet-1",
        GOOGLE_SA_JSON: sa,
      }),
    ).rejects.toThrow(/sheets_append_failed/);
  });

  it("mock SHEETS_MOCK=1 dual: familia + LEADS", async () => {
    clearSanchezMock();
    await sanchezArranzAdapter.persistLead(fullRow, { SHEETS_MOCK: "1" });
    expect(getSanchezMock(SANCHEZ_TAB_IMPLANTES)).toHaveLength(1);
    expect(getSanchezMock("LEADS")).toHaveLength(1);
  });
});
