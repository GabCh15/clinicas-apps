import { afterEach, describe, expect, it, vi } from "vitest";
import {
  goiAdapter,
  GOI_SHEET_HEADER,
  GOI_SHEET_ID_DEFAULT,
  leadRowToAppendValues,
  resetGoiFetch,
  setGoiFetch,
  type GoFetch,
} from "../functions/api/adapters/goi";
import type { LeadRow } from "../functions/api/adapters/base";

const EXPECTED_HEADER = [
  "FECHA",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
  "CAMPAÑA",
];

const row: LeadRow = {
  nombre: "María López",
  telefono: "+34612345678",
  email: "maria@example.com",
  horario: "tarde",
  consent: true,
  clinic: "goi",
  utms: { utm_source: "meta", utm_medium: "cpc", utm_campaign: "implantes-goi" },
  fbc: "fb.1.123.abc",
  fbp: "fb.1.456.def",
  estado: "nuevo",
  lead_id: "lead-42",
};

/** Real PKCS8 key → fake Service Account JSON (never leaves the test process). */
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

function mockFetch(routes: {
  headerValues?: string[][] | undefined;
  tokenStatus?: number;
  sheetsStatus?: number;
}) {
  const calls: Call[] = [];
  const fn: GoFetch = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (url === "https://oauth2.googleapis.com/token") {
      if ((routes.tokenStatus ?? 200) !== 200)
        return new Response("no", { status: routes.tokenStatus });
      return Response.json({ access_token: "tok-test", expires_in: 3600 });
    }
    if (url.includes("/values/") && (init?.method ?? "GET") === "GET") {
      return Response.json(
        routes.headerValues === undefined ? {} : { values: routes.headerValues },
      );
    }
    if ((init?.method ?? "GET") === "PUT") return Response.json({});
    if (url.includes(":append")) {
      if ((routes.sheetsStatus ?? 200) !== 200)
        return new Response("no", { status: routes.sheetsStatus });
      return Response.json({ updates: { updatedRows: 1 } });
    }
    return Response.json({});
  };
  setGoiFetch(fn);
  return calls;
}

afterEach(() => {
  resetGoiFetch();
  vi.unstubAllGlobals();
});

describe("sheets append (RED→GREEN)", () => {
  it("exact column order contract", () => {
    expect(GOI_SHEET_HEADER).toEqual(EXPECTED_HEADER);
    expect(leadRowToAppendValues(row)).toEqual([
      expect.any(String), // fechaISO
      "tarde",
      "María López",
      "+34612345678",
      "maria@example.com",
      "implantes-goi",
    ]);
  });

  it("defaults empty optionals: email/horario → ''", () => {
    const minimal: LeadRow = {
      nombre: "A",
      telefono: "+34600111222",
      consent: true,
      clinic: "goi",
      utms: {},
    };
    expect(leadRowToAppendValues(minimal).slice(1)).toEqual(["", "A", "+34600111222", "", ""]);
  });

  it("throws PII-free errors for missing SA JSON / invalid JSON and uses the code default for SHEET_ID", async () => {
    const sa = await makeSaJson();
    // Default en código: sin SHEET_ID_GOI en env usa GOI_SHEET_ID_DEFAULT.
    const defaultCalls = mockFetch({ headerValues: [EXPECTED_HEADER] });
    await goiAdapter.persistLead(row, { GOOGLE_SA_JSON: sa });
    const defaultAppend = defaultCalls.find((c) => c.url.includes(":append"));
    expect(defaultAppend).toBeDefined();
    expect(defaultAppend!.url).toContain(GOI_SHEET_ID_DEFAULT);
    await expect(
      goiAdapter.persistLead(row, { SHEET_ID_GOI: "s" }),
    ).rejects.toThrow(/GOOGLE_SA_JSON/);
    await expect(
      goiAdapter.persistLead(row, { SHEET_ID_GOI: "s", GOOGLE_SA_JSON: "nope{" }),
    ).rejects.toThrow(/GOOGLE_SA_JSON/);
    try {
      await goiAdapter.persistLead(row, {});
    } catch (e) {
      expect(String(e)).not.toContain("612345678");
      expect(String(e)).not.toContain("María");
    }
  });

  it("authenticates via JWT grant and appends the row (default tab)", async () => {
    const sa = await makeSaJson();
    const calls = mockFetch({ headerValues: [EXPECTED_HEADER] });
    await goiAdapter.persistLead(
      row,
      { SHEET_ID_GOI: "sheet-123", GOOGLE_SA_JSON: sa },
    );
    const token = calls.find((c) => c.url === "https://oauth2.googleapis.com/token");
    expect(token).toBeDefined();
    expect(String(token!.init?.body)).toContain(
      "grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer",
    );
    const append = calls.find((c) => c.url.includes(":append"));
    expect(append).toBeDefined();
    expect(append!.url).toContain("sheet-123");
    expect(append!.url).toContain("LEADS_IMPLANTES");
    const payload = JSON.parse(String(append!.init?.body)) as { values: string[][] };
    expect(payload.values[0][2]).toBe("María López");
    expect(payload.values[0]).toHaveLength(6);
    expect(payload.values[0][5]).toBe("implantes-goi");
  });

  it("writes the header row when the sheet is empty, skips it when present", async () => {
    const sa = await makeSaJson();
    const env = { SHEET_ID_GOI: "sheet-123", GOOGLE_SA_JSON: sa };
    const emptyCalls = mockFetch({ headerValues: [] });
    await goiAdapter.persistLead(row, env);
    expect(emptyCalls.some((c) => (c.init?.method ?? "") === "PUT")).toBe(true);

    const fullCalls = mockFetch({ headerValues: [EXPECTED_HEADER] });
    await goiAdapter.persistLead(row, env);
    expect(fullCalls.some((c) => (c.init?.method ?? "") === "PUT")).toBe(false);
  });

  it("maps token/sheets non-2xx to PII-free sheets_* errors", async () => {
    const sa = await makeSaJson();
    const env = { SHEET_ID_GOI: "sheet-123", GOOGLE_SA_JSON: sa };
    mockFetch({ headerValues: [EXPECTED_HEADER], tokenStatus: 400 });
    await expect(goiAdapter.persistLead(row, env)).rejects.toThrow(/sheets_token_failed/);
    mockFetch({ headerValues: [EXPECTED_HEADER], sheetsStatus: 403 });
    try {
      await goiAdapter.persistLead(row, env);
      expect.unreachable();
    } catch (e) {
      expect(String(e)).toMatch(/sheets_append_failed/);
      expect(String(e)).not.toContain("612345678");
    }
  });

  it("never hits real network: all calls go through the injected fetch", async () => {
    const sa = await makeSaJson();
    const calls = mockFetch({ headerValues: [EXPECTED_HEADER] });
    await goiAdapter.persistLead(
      row,
      { SHEET_ID_GOI: "sheet-123", GOOGLE_SA_JSON: sa },
    );
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) {
      expect(c.url).toMatch(/^https:\/\/(oauth2|sheets)\.googleapis\.com\//);
    }
  });
});
