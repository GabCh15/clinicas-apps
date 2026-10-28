import { afterEach, describe, expect, it } from "vitest";
import {
  FADES_SHEET_HEADER,
  FADES_SHEET_ID_DEFAULT,
  SHEET_TAB_FADES,
  fadesAdapter,
  leadRowToAppendValues,
  resetFadesFetch,
  resolveFadesCampaign,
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

/** Google Sheets seam: the tab answers its live row 1; every write is recorded. */
function mockSheets(liveByTab: Record<string, string[]>) {
  const calls: Call[] = [];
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
    if (url.includes("/values/") && method === "GET") {
      const range = decodeURIComponent(url.split("/values/")[1] ?? "");
      const tab = range.split("!")[0].replace(/^'|'$/g, "");
      const live = liveByTab[tab] ?? LIVE_IMPLANTES_ROW_1;
      return Response.json({ values: [live] });
    }
    if (method === "PUT") return Response.json({});
    if (url.includes(":append")) return Response.json({ updates: { updatedRange: "X!A2:Z2" } });
    return Response.json({});
  };
  setFadesFetch(fn);
  return { calls };
}

function appendCall(calls: Call[], tab: string): Call {
  const found = calls.find(
    (c) =>
      c.method === "POST" &&
      decodeURIComponent(c.url).includes(`'${tab}'`) &&
      c.url.includes(":append"),
  );
  expect(found).toBeDefined();
  return found!;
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

  it("appends 26 values in A..Z without touching row 1 of the live header", async () => {
    const sa = await makeSaJson();
    const { calls } = mockSheets({ [SHEET_TAB_FADES]: LIVE_IMPLANTES_ROW_1 });

    await fadesAdapter.persistLead(lead, {
      SHEET_ID_FADES: "sheet-1",
      GOOGLE_SA_JSON: sa,
    });

    const append = appendCall(calls, SHEET_TAB_FADES);
    // Scoped to the declared width: append detection never leaves A..Z.
    expect(decodeURIComponent(append.url)).toContain(`'${SHEET_TAB_FADES}'!A:Z:append`);
    expect(append.values).toHaveLength(1);
    const row = append.values![0];
    expect(row).toHaveLength(COLUMN_COUNT);
    expect(row[FECHA_ENTRADA_IDX]).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(row[HORARIO_IDX]).toBe("manana");
    expect(row[NOMBRE_IDX]).toBe("Ana");
    expect(row[MOVIL_IDX]).toBe("600111222");
    expect(row[EMAIL_IDX]).toBe("ana@x.es");
    expect(row[FECHA_IDX]).toBe("");
    expect(row[CAMPANA_IDX]).toBe("52564107031594");

    // No header rewrite: no PUT at all, and no write targeting row 1.
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(0);
    calls.forEach((c) => {
      expect(decodeURIComponent(c.url)).not.toContain("!A1:");
    });
    // The only read is row 1 (header inspection); nothing writes it.
    const writes = calls.filter((c) => c.method !== "GET" && c.url !== "https://oauth2.googleapis.com/token");
    expect(writes).toHaveLength(1);
    expect(writes[0].url).toBe(append.url);
  });

  it("writes into the sheet id and tab the env points at", async () => {
    const sa = await makeSaJson();
    const { calls } = mockSheets({ "LEADS_IMPLANTES_TEST": LIVE_IMPLANTES_ROW_1 });

    await fadesAdapter.persistLead(lead, {
      GOOGLE_SA_JSON: sa,
      SHEET_TAB_FADES: "LEADS_IMPLANTES_TEST",
    });

    const append = appendCall(calls, "LEADS_IMPLANTES_TEST");
    expect(decodeURIComponent(append.url)).toContain(
      `https://sheets.googleapis.com/v4/spreadsheets/${FADES_SHEET_ID_DEFAULT}/values/`,
    );
    expect(decodeURIComponent(append.url)).toContain("'LEADS_IMPLANTES_TEST'!A:Z:append");
  });

  it("SHEETS_MOCK=1 still resolves without any network call", async () => {
    const { calls } = mockSheets({ [SHEET_TAB_FADES]: LIVE_IMPLANTES_ROW_1 });

    await fadesAdapter.persistLead(lead, { SHEETS_MOCK: "1" });

    expect(calls).toHaveLength(0);
  });
});
