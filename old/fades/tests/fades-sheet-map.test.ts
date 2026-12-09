import { afterEach, describe, expect, it } from "vitest";
import { requiredIngestaHeader } from "../functions/api/_lib/sheetContract";
import {
  FADES_SHEET_HEADER,
  FADES_SHEET_ID_DEFAULT,
  SHEET_TAB_FADES,
  fadesAdapter,
  leadRowToAppendValues,
  resetFadesFetch,
  resolveFadesCampaign,
  resolveFadesLeadId,
  resolveFadesStepTwoDetail,
  setFadesFetch,
} from "../functions/api/adapters/fades";
import type { LeadRow } from "../functions/api/adapters/base";

/**
 * Ground truth: live row 1 of the real `LEADS_IMPLANTES` tab in sheet
 * `1Esnd6HXGhjEfDfidVPio8-Or2Oe-wi62cvldmKyJThk` (26 columns A..Z, measured
 * live). Only FECHA ENTRADA / HORARIO / NOMBRE / MÓVIL / EMAIL / CAMPAÑA are
 * app-owned; every other column belongs to the clinic and must stay "".
 */
const LIVE_IMPLANTES_ROW_1 = [
  "FECHA ENTRADA",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
  "INTENTO CONTACTO #1",
  "INTENTO CONTACTO #2",
  "INTENTO CONTACTO #3",
  "WHATSAPP",
  "¿QUIEN HA LLAMADO?",
  "FECHA CITA",
  "¿ AGENDADO ?",
  "¿ ACUDIÓ ?",
  "¿ COMPRÓ ?",
  "¿ COMPRÓ MÁS ?",
  "OBSERVACIONES",
  "PRESUPUESTO (€)",
  "ACEPTADO (€)",
  "FACTURACIÓN (€)",
  "ESTADO",
  "OBSERVACIONES POST PRESUPUESTO",
  "ACTUALIZACIÓN SEMANAL",
  "",
  "MOTIVO DE ACTUALIZACIÓN - ESTADO DEL CLIENTE",
  "FECHA",
  "CAMPAÑA",
];

const COLUMN_COUNT = 26;
const FECHA_ENTRADA_IDX = 0;
const HORARIO_IDX = 1;
const NOMBRE_IDX = 2;
const MOVIL_IDX = 3;
const EMAIL_IDX = 4;
const FECHA_IDX = 24;
const CAMPANA_IDX = 25;

const FECHA = "2026-10-21T15:06:34.499Z";

const lead: LeadRow = {
  nombre: "Ana",
  telefono: "600111222",
  email: "ana@x.es",
  horario: "manana",
  consent: true,
  clinic: "fades",
  utms: { utm_source: "meta", utm_campaign: "52564107031594" },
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
  method: string;
  values?: string[][];
}

/** Sparse cells of one row: 0-based column index → value. */
type SparseRow = Record<number, string>;
/** 1-based row number → sparse cells. Row 1 is the header. */
type SheetRows = Map<number, SparseRow>;

const SHEETS_BASE = "https://sheets.googleapis.com/v4/spreadsheets";

/** Cabecera canónica de la consolidada, la misma que declara el contrato. */
const REQUIRED_INGESTA_HEADER = requiredIngestaHeader();

/** Sparse cells → a dense cell array trimmed at its last value (like Google). */
function denseCells(row: SparseRow): string[] {
  const indexes = Object.keys(row).map(Number);
  if (indexes.length === 0) return [];
  const cells = new Array(Math.max(...indexes) + 1).fill("");
  for (const i of indexes) cells[i] = String(row[i] ?? "");
  return cells;
}

/**
 * Google Sheets seam over one fake tab. `header` answers a row 1 read
 * (`!1:1`); block reads answer the requested A<start>:<col><end> window and,
 * like Google, never serve cells outside the requested range, so stray legacy
 * content beyond the scan range stays invisible exactly as in production.
 * Every request is recorded.
 */
function mockSheets(input: { tab?: string; header?: string[]; rows?: SheetRows } = {}) {
  const tab = input.tab ?? SHEET_TAB_FADES;
  const header = input.header ?? LIVE_IMPLANTES_ROW_1;
  const rows: SheetRows = input.rows ?? new Map();
  const calls: Call[] = [];
  const scans: string[] = [];
  const fn = async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    let values: string[][] | undefined;
    if (init?.body) {
      try {
        values = (JSON.parse(String(init.body)) as { values?: string[][] }).values;
      } catch {
        values = undefined;
      }
    }
    calls.push({ url, method, values });
    if (url === "https://oauth2.googleapis.com/token") {
      return Response.json({ access_token: "tok-test", expires_in: 3600 });
    }
    if (url.startsWith(`${SHEETS_BASE}/`) && url.includes("includeGridData=true")) {
      const lastRow = Math.max(1, ...rows.keys());
      const rowData = [header, ...Array.from({ length: lastRow - 1 }, (_, index) => denseCells(rows.get(index + 2) ?? {}))]
        .map((cells) => ({
          values: cells.map((value) => value === "" ? {} : { userEnteredValue: { stringValue: value } }),
        }));
      return Response.json({ sheets: [{ properties: { title: tab }, data: [{ rowData }] }] });
    }
    if (url.includes("/values/") && method === "GET") {
      const range = decodeURIComponent(url.split("/values/")[1] ?? "");
      const [tabPart, a1 = ""] = range.split("!");
      const pedida = tabPart.replace(/^'|'$/g, "");
      // La consolidada LEADS es otra pestaña, con la cabecera canónica de 12
      // columnas y sin filas: la escritura doble apoya ahí y no toca la fila 1.
      if (pedida === "LEADS") {
        if (a1 === "1:1") return Response.json({ values: [REQUIRED_INGESTA_HEADER] });
        return Response.json({ values: [] });
      }
      if (pedida !== tab) return Response.json({ values: [] });
      if (a1 === "1:1") return Response.json({ values: [header] });
      scans.push(a1);
      const m = a1.match(/^A(\d+):([A-Z]+)(\d+)$/);
      if (!m) return Response.json({ values: [] });
      const start = Number(m[1]);
      const end = Number(m[3]);
      const window: string[][] = [];
      let lastContent = -1;
      for (let r = start; r <= end; r++) {
        window.push(denseCells(rows.get(r) ?? {}));
        if (window[window.length - 1].some((c) => c.trim().length > 0)) lastContent = window.length - 1;
      }
      return Response.json({ values: lastContent < 0 ? [] : window.slice(0, lastContent + 1) });
    }
    if (url.includes(":append")) return Response.json({ updates: { updatedRange: "X!A2:Z2" } });
    return Response.json({});
  };
  setFadesFetch(fn);
  return { calls, scans };
}

/** Writes to the values endpoint (row PUTs and header PUTs), in order. */
function valueWrites(calls: Call[]): Call[] {
  // Solo la pestaña de la clínica: la consolidada LEADS es otra escritura y su
  // recuento se afirma aparte.
  return calls.filter(
    (c) =>
      c.method !== "GET" &&
      c.url.includes("/values/") &&
      decodeURIComponent(c.url).includes(SHEET_TAB_FADES),
  );
}

/** The single lead-row PUT the adapter must issue. */
function leadRowPut(calls: Call[]): Call {
  const puts = valueWrites(calls).filter(
    (c) => c.method === "PUT" && !decodeURIComponent(c.url).includes("!A1:"),
  );
  expect(puts).toHaveLength(1);
  return puts[0];
}

function appendPosts(calls: Call[]): Call[] {
  return calls.filter(
    (c) =>
      c.method === "POST" &&
      c.url.includes(":append") &&
      decodeURIComponent(c.url).includes(SHEET_TAB_FADES),
  );
}

/** Cell rows for a tab whose leads run from row 2 through `lastRow`. */
function leadsThrough(lastRow: number): SheetRows {
  const rows: SheetRows = new Map();
  for (let r = 2; r <= lastRow; r++) {
    rows.set(r, {
      0: "2026-01-01T08:00:00.000Z",
      1: "manana",
      2: `Lead ${r}`,
      3: `60000${String(r).padStart(4, "0")}`,
      4: `lead${r}@example.com`,
    });
  }
  return rows;
}

describe("fades LEADS_IMPLANTES column map (live row 1, 26 columns A..Z)", () => {
  afterEach(() => resetFadesFetch());

  it("declares the exact 26 live column names in order", () => {
    expect(FADES_SHEET_HEADER).toHaveLength(COLUMN_COUNT);
    expect(FADES_SHEET_HEADER).toEqual(LIVE_IMPLANTES_ROW_1);
    expect(FADES_SHEET_HEADER[FECHA_ENTRADA_IDX]).toBe("FECHA ENTRADA");
    expect(FADES_SHEET_HEADER[FECHA_IDX]).toBe("FECHA");
    expect(FADES_SHEET_HEADER[CAMPANA_IDX]).toBe("CAMPAÑA");
    expect(FADES_SHEET_HEADER[22]).toBe("");
  });

  it("maps a lead onto its declared index, blank everywhere the clinic owns", () => {
    const values = leadRowToAppendValues(lead, FECHA);

    expect(values).toHaveLength(COLUMN_COUNT);
    expect(values[FECHA_ENTRADA_IDX]).toBe(FECHA);
    expect(values[HORARIO_IDX]).toBe("manana");
    expect(values[NOMBRE_IDX]).toBe("Ana");
    expect(values[MOVIL_IDX]).toBe("600111222");
    expect(values[EMAIL_IDX]).toBe("ana@x.es");
    expect(values[CAMPANA_IDX]).toBe("52564107031594");
    // FECHA (Y) is a human tracking column: the ISO timestamp never lands there.
    expect(values[FECHA_IDX]).toBe("");
    const appOwned = new Set([FECHA_ENTRADA_IDX, HORARIO_IDX, NOMBRE_IDX, MOVIL_IDX, EMAIL_IDX, CAMPANA_IDX]);
    values.forEach((value, i) => {
      if (appOwned.has(i)) return;
      expect(`${i}:${value}`).toBe(`${i}:`);
    });
  });

  it("keeps campaign optional: absent or blank utm_campaign resolves to an empty cell", () => {
    expect(resolveFadesCampaign({ ...lead, utms: {} })).toBe("");
    expect(resolveFadesCampaign({ ...lead, utms: { utm_campaign: "   " } })).toBe("");
    expect(leadRowToAppendValues({ ...lead, utms: {} }, FECHA)[CAMPANA_IDX]).toBe("");
  });

  it("writes 26 values into A..Z with a PUT to the first free row (never :append)", async () => {
    const sa = await makeSaJson();
    const { calls } = mockSheets();

    await fadesAdapter.persistLead(lead, {
      GOOGLE_SA_JSON: sa,
    });

    const put = leadRowPut(calls);
    // Header row 1 already has every declared name, so the lead lands on row 2.
    expect(decodeURIComponent(put.url)).toContain(`'${SHEET_TAB_FADES}'!A2:Z2?`);
    expect(put.values).toHaveLength(1);
    const row = put.values![0];
    expect(row).toHaveLength(COLUMN_COUNT);
    expect(row[FECHA_ENTRADA_IDX]).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(row[HORARIO_IDX]).toBe("manana");
    expect(row[NOMBRE_IDX]).toBe("Ana");
    expect(row[MOVIL_IDX]).toBe("600111222");
    expect(row[EMAIL_IDX]).toBe("ana@x.es");
    expect(row[FECHA_IDX]).toBe("");
    expect(row[CAMPANA_IDX]).toBe("52564107031594");
    expect(appendPosts(calls)).toHaveLength(0);
    // The lead row is the only write: row 1 is never rewritten.
    expect(valueWrites(calls)).toHaveLength(1);
    valueWrites(calls).forEach((c) => {
      expect(decodeURIComponent(c.url)).not.toContain("!A1:");
    });
  });

  it("puts the lead under the last NOMBRE row even with stray legacy cells below it", async () => {
    const sa = await makeSaJson();
    // Leads up to row 31 (every real lead carries a NOMBRE), plus inherited
    // leftover content far below in a column the app does not own.
    const rows = leadsThrough(31);
    rows.set(40, { 19: "nota heredada", 25: "jornada-vehiculos" });
    const { calls, scans } = mockSheets({ rows });

    await fadesAdapter.persistLead(lead, {
      GOOGLE_SA_JSON: sa,
    });

    // Last row with a NOMBRE is 31 → exactly A32:Z32, not row 41.
    const put = leadRowPut(calls);
    expect(decodeURIComponent(put.url)).toContain(
      `'${SHEET_TAB_FADES}'!A32:Z32?valueInputOption=USER_ENTERED`,
    );
    expect(put.values![0]).toHaveLength(COLUMN_COUNT);
    expect(put.values![0][FECHA_ENTRADA_IDX]).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(put.values![0][NOMBRE_IDX]).toBe("Ana");
    expect(put.values![0][CAMPANA_IDX]).toBe("52564107031594");
    // The stray row 40 never pulls the write down, and the scan stays in A..Z.
    expect(decodeURIComponent(put.url)).not.toContain("A41:Z41");
    expect(scans.length).toBeGreaterThan(0);
    for (const scan of scans) {
      expect(scan.replace(/^A\d+:/, "").replace(/\d+$/, "")).toBe("Z");
    }
  });

  it("never uses the POST :append path for the lead row", async () => {
    const sa = await makeSaJson();
    const rows = leadsThrough(3);
    const { calls } = mockSheets({ rows });

    await fadesAdapter.persistLead(lead, { GOOGLE_SA_JSON: sa });

    expect(appendPosts(calls)).toHaveLength(0);
    expect(leadRowPut(calls)).toBeDefined();
  });

  it("never rewrites row 1 when it already carries the expected names", async () => {
    const sa = await makeSaJson();
    const rows = leadsThrough(5);
    const { calls } = mockSheets({ rows });

    await fadesAdapter.persistLead(lead, { GOOGLE_SA_JSON: sa });

    // Exactly one write, and it is the lead row below the last lead (row 6).
    const writes = valueWrites(calls);
    expect(writes).toHaveLength(1);
    expect(writes[0].method).toBe("PUT");
    expect(decodeURIComponent(writes[0].url)).toContain(`'${SHEET_TAB_FADES}'!A6:Z6?`);
    // Nothing writes the header range, and row 1 is only ever read.
    writes.forEach((c) => {
      expect(decodeURIComponent(c.url)).not.toContain("!A1:");
    });
    const reads = calls.filter((c) => c.method === "GET" && c.url.includes("/values/"));
    expect(reads.some((c) => decodeURIComponent(c.url).includes("!1:1"))).toBe(true);
  });

  it("writes into the sheet id and tab the env points at", async () => {
    const sa = await makeSaJson();
    const { calls } = mockSheets({ tab: SHEET_TAB_FADES });

    await fadesAdapter.persistLead(lead, {
      GOOGLE_SA_JSON: sa,
      // La variable apunta a otro tab a propósito: debe ignorarse.
      SHEET_TAB_FADES: "LEADS_IMPLANTES_TEST",
    });

    const put = leadRowPut(calls);
    expect(put.url).toContain(`${SHEETS_BASE}/${FADES_SHEET_ID_DEFAULT}/values/`);
    expect(decodeURIComponent(put.url)).toContain(`'${SHEET_TAB_FADES}'!A2:Z2?`);
  });

  it("SHEETS_MOCK=1 still resolves without any network call", async () => {
    const { calls } = mockSheets();

    await fadesAdapter.persistLead(lead, { SHEETS_MOCK: "1" });

    expect(calls).toHaveLength(0);
  });

  it("returns a stable lead id after Carmona step 1", async () => {
    const sa = await makeSaJson();
    const { calls } = mockSheets();
    const row = { ...lead, slug: "carmona", step: 1, email: undefined, horario: undefined };

    const result = await fadesAdapter.persistLead(row, { GOOGLE_SA_JSON: sa });

    expect(result).toEqual({ id: resolveFadesLeadId(row) });
    const written = leadRowPut(calls).values![0];
    expect(written[NOMBRE_IDX]).toBe("Ana");
    expect(written[MOVIL_IDX]).toBe("600111222");
    expect(written[HORARIO_IDX]).toBe("");
    expect(written[EMAIL_IDX]).toBe("");
  });

  it("completes the existing Carmona row instead of appending a duplicate", async () => {
    const sa = await makeSaJson();
    const rows = leadsThrough(4);
    rows.set(5, { 0: FECHA, 2: "Ana", 3: "600111222" });
    const { calls } = mockSheets({ rows });
    const row: LeadRow = {
      ...lead,
      slug: "carmona",
      step: 2,
      lead_id: "fades-test",
      situacion: "Me duele una muela",
      horario: "tarde",
    };

    await fadesAdapter.persistLead(row, { GOOGLE_SA_JSON: sa });

    expect(resolveFadesStepTwoDetail(row)).toBe("Tarde · Me duele una muela");
    const writes = valueWrites(calls);
    expect(writes).toHaveLength(2);
    expect(decodeURIComponent(writes[0].url)).toContain(`'${SHEET_TAB_FADES}'!B5:B5?`);
    expect(writes[0].values).toEqual([["Tarde · Me duele una muela"]]);
    expect(decodeURIComponent(writes[1].url)).toContain(`'${SHEET_TAB_FADES}'!E5:E5?`);
    expect(writes[1].values).toEqual([["ana@x.es"]]);
    expect(appendPosts(calls)).toHaveLength(0);
  });
});
