import { afterEach, describe, expect, it, vi } from "vitest";
import {
  goiAdapter,
  GOI_SHEET_HEADER,
  GOI_SHEET_ID_DEFAULT,
  WHATSAPP_LINK_FORMULA,
  leadRowToAppendValues,
  resetGoiFetch,
  setGoiFetch,
  type GoFetch,
} from "../functions/api/adapters/goi";
import { toColLetters } from "../functions/api/adapters/sheets";
import type { LeadRow } from "../functions/api/adapters/base";

/**
 * Fila 1 VIVA de LEADS_IMPLANTES (2026-10-15, A..AC, 29 columnas): sin
 * `NOMBRE Y EDAD DEL NIÑO`, con 4 INTENTO, `TELEFONO` y
 * `MOTIVO DE ACTUALIZACIÓN - ESTADO DEL CLIENTE`.
 */
const LIVE_IMPLANTES_HEADER = [
  "FECHA",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  "NOMBRE",
  "TELEFONO",
  "EMAIL",
  "INTENTO DE CONTACTO #1",
  "INTENTO DE CONTACTO #2",
  "INTENTO DE CONTACTO #3",
  "INTENTO DE CONTACTO #4",
  "ENLACE WHATSAPP",
  "ENVIO WHATSAPP",
  "FECHA CITA",
  "¿AGENDADO?",
  "RECORDATORIO DE ASISTENCIA 24H",
  "RECORDATORIO DE ASISTENCIA 3H",
  "¿ACUDIÓ?",
  "¿COMPRÓ?",
  "¿COMPRÓ MÁS?",
  "OBSERVACIONES",
  "PRESUPUESTO (€)",
  "ACEPTADO (€)",
  "FACTURACIÓN (€)",
  "ESTADO",
  "OBSERVACIONES POST PRESUPUESTO",
  "ACTUALIZACIÓN SEMANAL",
  "MOTIVO DE ACTUALIZACIÓN - ESTADO DEL CLIENTE",
  "ID",
  "UTM_SOURCE",
  "UTM_MEDIUM",
];

/** Cabecera canónica del adapter: viva + UTM_CAMPAIGN (AD). */
const EXPECTED_HEADER = [...LIVE_IMPLANTES_HEADER, "UTM_CAMPAIGN"];

/** 1-based 27..30 → AA, AB, AC, AD. */
const ID_COL = toColLetters(27);
const SOURCE_COL = toColLetters(28);
const MEDIUM_COL = toColLetters(29);
const CAMPAIGN_COL = toColLetters(30);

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

function appendRow(calls: Call[]): string[] {
  const append = calls.find((c) => c.url.includes(":append"));
  expect(append).toBeDefined();
  return (JSON.parse(String(append!.init?.body)) as { values: string[][] }).values[0];
}

function putRow(calls: Call[]): string[] | undefined {
  const put = calls.find((c) => (c.init?.method ?? "GET") === "PUT");
  return put
    ? (JSON.parse(String(put.init!.body)) as { values: string[][] }).values[0]
    : undefined;
}

afterEach(() => {
  resetGoiFetch();
  vi.unstubAllGlobals();
});

describe("sheets append (RED→GREEN)", () => {
  it("exact column order contract", () => {
    expect(GOI_SHEET_HEADER).toEqual(EXPECTED_HEADER);
    expect(GOI_SHEET_HEADER).toHaveLength(30);
    expect(leadRowToAppendValues(row)).toEqual([
      expect.any(String), // fechaISO
      "tarde",
      "María López",
      "+34612345678",
      "maria@example.com",
      "", // INTENTO DE CONTACTO #1
      "", // INTENTO DE CONTACTO #2
      "", // INTENTO DE CONTACTO #3
      "", // INTENTO DE CONTACTO #4
      WHATSAPP_LINK_FORMULA, // ENLACE WHATSAPP: lo escribe la app
      ...Array(16).fill(""), // ENVIO WHATSAPP .. MOTIVO DE ACTUALIZACIÓN
      "lead-42", // ID
      "meta", // UTM_SOURCE
      "cpc", // UTM_MEDIUM
      "implantes-goi", // UTM_CAMPAIGN
    ]);
  });

  it("defaults empty optionals: email/horario → '' and derives a non-empty ID", () => {
    const minimal: LeadRow = {
      nombre: "A",
      telefono: "+34600111222",
      consent: true,
      clinic: "goi",
      utms: {},
    };
    const values = leadRowToAppendValues(minimal);
    expect(values).toHaveLength(30);
    expect(values.slice(1, 5)).toEqual(["", "A", "+34600111222", ""]);
    const clinicCols = Array(21).fill("");
    clinicCols[4] = WHATSAPP_LINK_FORMULA;
    expect(values.slice(5, 26)).toEqual(clinicCols);
    expect(values[26]).toMatch(/^goi-[0-9a-f]{16}$/);
    expect(values.slice(27)).toEqual(["", "", ""]);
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
    expect(append!.url).toContain(GOI_SHEET_ID_DEFAULT);
    expect(append!.url).toContain("LEADS_IMPLANTES");
    const values = appendRow(calls);
    expect(values[2]).toBe("María López");
    expect(values).toHaveLength(30);
    expect(values[26]).toBe("lead-42");
    expect(values[27]).toBe("meta");
    expect(values[28]).toBe("cpc");
    expect(values[29]).toBe("implantes-goi");
  });

  it("(b) canonical offsets: ID→AA, UTM_SOURCE→AB, UTM_MEDIUM→AC, UTM_CAMPAIGN→AD", async () => {
    const sa = await makeSaJson();
    expect([ID_COL, SOURCE_COL, MEDIUM_COL, CAMPAIGN_COL]).toEqual(["AA", "AB", "AC", "AD"]);
    // Header vivo de 29 columnas: falta UTM_CAMPAIGN → se extiende (PUT) y el
    // valor cae al final (AD). ID/UTM_* van bajo su nombre (AA..AC).
    const calls = mockFetch({ headerValues: [LIVE_IMPLANTES_HEADER] });
    await goiAdapter.persistLead(row, { SHEET_ID_GOI: "sheet-123", GOOGLE_SA_JSON: sa });
    const values = appendRow(calls);
    expect(values).toHaveLength(30);
    expect(values[26]).toBe("lead-42");
    expect(values[27]).toBe("meta");
    expect(values[28]).toBe("cpc");
    expect(values[29]).toBe("implantes-goi");
    expect(putRow(calls)).toEqual(EXPECTED_HEADER);
  });

  it("(c) sin UTMs appendea una fila de ancho canónico con atribución vacía", async () => {
    const sa = await makeSaJson();
    const noUtms: LeadRow = { ...row, utms: {}, lead_id: undefined };
    const calls = mockFetch({ headerValues: [EXPECTED_HEADER] });
    await goiAdapter.persistLead(noUtms, { SHEET_ID_GOI: "sheet-123", GOOGLE_SA_JSON: sa });
    const values = appendRow(calls);
    expect(values).toHaveLength(30);
    expect(values[26]).toMatch(/^goi-[0-9a-f]{16}$/);
    expect(values[27]).toBe("");
    expect(values[28]).toBe("");
    expect(values[29]).toBe("");
    // Header ya canónico: ninguna escritura extra.
    expect(putRow(calls)).toBeUndefined();
  });

  it("writes the header row when the sheet is empty, skips it when present", async () => {
    const sa = await makeSaJson();
    const env = { SHEET_ID_GOI: "sheet-123", GOOGLE_SA_JSON: sa };
    const emptyCalls = mockFetch({ headerValues: [] });
    await goiAdapter.persistLead(row, env);
    expect(emptyCalls.some((c) => (c.init?.method ?? "") === "PUT")).toBe(true);
    expect(putRow(emptyCalls)).toEqual(EXPECTED_HEADER);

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
