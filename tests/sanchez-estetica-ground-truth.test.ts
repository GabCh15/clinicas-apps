import { afterEach, describe, expect, it } from "vitest";
import {
  SANCHEZ_ESTETICA_HEADER,
  SANCHEZ_RAW_HEADER,
  SANCHEZ_RAW_TAB,
  SANCHEZ_TAB_ESTETICA,
  SANCHEZ_TAB_VUELTA_COLE,
  SANCHEZ_VUELTA_COLE_HEADER,
  leadRowToEsteticaValues,
  resetSanchezFetch,
  sanchezArranzAdapter,
  setSanchezFetch,
} from "../functions/api/adapters/sanchez-arranz";
import { ensureHeaderAndAppend } from "../functions/api/adapters/sheets";
import type { LeadRow } from "../functions/api/adapters/base";

/**
 * Ground truth: live row 1 of the real `LEADS_ESTETICA` tab (24 columns A..X),
 * read 2026-10-21 from the Sánchez Arranz sheet. A..F are the app-owned
 * identity prefix; G..X are the clinic's working block (call attempts, status,
 * budget, notes) and the app never writes, reads or reorders them. Cell 23
 * (index 22) is empty in the live sheet.
 */
const LIVE_ESTETICA_ROW_1 = [
  "FECHA ENTRADA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
  "CONSULTA",
  "SLUG",
  "INTENTO CONTACTO #1",
  "INTENTO CONTACTO #2",
  "INTENTO CONTACTO #3",
  "ENLACE WHATSAPP",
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
];

/** Live row 1 of `LEADS_VUELTA AL COLE` (23 columns): its 2nd column is the
 * clinic's "AÑOS " (uppercase + trailing space), while the adapter declares
 * lowercase "años". Kept here to prove the DEFAULT alignment of the other
 * tabs does not change: without the new option, vuelta-cole keeps appending
 * its missing name at the end of the row and rewriting row 1 with a PUT. */
const LIVE_VUELTA_COLE_ROW_1 = [
  "FECHA ENTRADA",
  "AÑOS ",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
  "INTENTO CONTACTO #1",
  "INTENTO CONTACTO #2",
  "INTENTO CONTACTO #3",
  "ENLACE WHATSAPP",
  "FECHA CITA",
  "¿AGENDADO?",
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
  "",
];

const APP_PREFIX_LENGTH = 6;

/** Estetica lead: valoración form (consulta + slug), empty email allowed. */
const esteticaRow: LeadRow = {
  nombre: "Victoria Diezonso Diez alonso",
  telefono: "34634223514",
  email: "diezalonsovictoria@gmail.com",
  slug: "estetica",
  consulta: "Quiero una valoración",
  consent: true,
  clinic: "sanchez-arranz",
  utms: { utm_source: "meta", utm_campaign: "estetica" },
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

/**
 * Google Sheets seam: each tab answers the live row 1 given for it (so the
 * test decides the header drift) and every PUT/append is recorded.
 */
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
      const live = liveByTab[tab] ?? SANCHEZ_RAW_HEADER;
      return Response.json({ values: [live] });
    }
    if (method === "PUT") return Response.json({});
    if (url.includes(":append")) return Response.json({ updates: { updatedRange: "X!A2:X2" } });
    return Response.json({});
  };
  setSanchezFetch(fn);
  return { calls };
}

function appendCall(calls: Call[], tab: string): Call {
  const found = calls.find(
    (c) => c.method === "POST" && decodeURIComponent(c.url).includes(`'${tab}'`) && c.url.includes(":append"),
  );
  expect(found).toBeDefined();
  return found!;
}

function appendValues(calls: Call[], tab: string): string[] {
  const append = appendCall(calls, tab);
  expect(append.values).toHaveLength(1);
  return append.values![0];
}

function headerPuts(calls: Call[]): Call[] {
  return calls.filter((c) => c.method === "PUT" && c.url.includes("/values/"));
}

/**
 * Fila 1 sin los seis nombres de identidad: es el estado que produjo la fila
 * desplazada del 2026-10-21T15:06:34Z (23 celdas vacías = ancho vivo y luego
 * fecha/nombre/móvil en X/Y/Z). Se modela con el bloque de la clínica solo.
 */
const IDENTITY_ABSENT_ROW_1 = LIVE_ESTETICA_ROW_1.slice(APP_PREFIX_LENGTH);

/** Drift medido en estas hojas (tildes, espacios de borde, alias de columna):
 * el valor no puede depender de que la fila 1 viva esté tecleada byte a byte. */
const IDENTITY_DRIFT_ROW_1 = [
  "FECHA DE ENTRADA",
  "NOMBRE ",
  "MO\u0301VIL",
  ...LIVE_ESTETICA_ROW_1.slice(3),
];

describe("sanchez estetica ground truth (live LEADS_ESTETICA row 1)", () => {
  afterEach(() => resetSanchezFetch());

  it("la fila 1 viva tiene 24 columnas y A..F son el prefijo de identidad", () => {
    expect(LIVE_ESTETICA_ROW_1).toHaveLength(24);
    expect(LIVE_ESTETICA_ROW_1[22]).toBe("");
    expect(SANCHEZ_ESTETICA_HEADER).toEqual(["FECHA ENTRADA", "NOMBRE", "MÓVIL", "EMAIL", "CONSULTA", "SLUG"]);
    expect(SANCHEZ_ESTETICA_HEADER).toEqual(LIVE_ESTETICA_ROW_1.slice(0, APP_PREFIX_LENGTH));
  });

  it("leadRowToEsteticaValues: 6 valores de identidad en orden", () => {
    expect(leadRowToEsteticaValues(esteticaRow, "2026-10-21T15:06:34.499Z")).toEqual([
      "2026-10-21T15:06:34.499Z",
      "Victoria Diezonso Diez alonso",
      "34634223514",
      "diezalonsovictoria@gmail.com",
      "Quiero una valoración",
      "estetica",
    ]);
  });

  it("fila 1 viva: los 6 valores caen en A..F, resto del ancho vivo vacío y sin PUT", async () => {
    const sa = await makeSaJson();
    const { calls } = mockSheets({ [SANCHEZ_TAB_ESTETICA]: LIVE_ESTETICA_ROW_1 });
    await sanchezArranzAdapter.persistLead(esteticaRow, {
      SHEET_ID_SANCHEZ_ARRANZ: "sheet-1",
      GOOGLE_SA_JSON: sa,
    });

    const estetica = appendValues(calls, SANCHEZ_TAB_ESTETICA);
    // Append acotado a A:F (scopeAppendToDeclaredWidth): el formato del
    // cliente más allá de F no desplaza el append y no se toca.
    expect(decodeURIComponent(appendCall(calls, SANCHEZ_TAB_ESTETICA).url)).toContain(
      `'${SANCHEZ_TAB_ESTETICA}'!A:F:append`,
    );
    expect(estetica).toHaveLength(APP_PREFIX_LENGTH);
    const fecha = estetica[0];
    expect(fecha).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(estetica.slice(1, APP_PREFIX_LENGTH)).toEqual([
      "Victoria Diezonso Diez alonso",
      "34634223514",
      "diezalonsovictoria@gmail.com",
      "Quiero una valoración",
      "estetica",
    ]);
    // G..X (bloque de la clínica) intacto: fuera del rango del append.
    // La fila 1 del cliente nunca se reescribe.
    expect(headerPuts(calls)).toHaveLength(0);
  });

  it.each([
    ["los seis nombres ausentes (el estado del incidente 2026-10-21)", IDENTITY_ABSENT_ROW_1],
    ["nombres con drift de tildes/espacios/alias", IDENTITY_DRIFT_ROW_1],
  ])("%s: la identidad cae igual en A..F y la fila 1 no se toca", async (_caso, liveRow) => {
    const sa = await makeSaJson();
    const { calls } = mockSheets({ [SANCHEZ_TAB_ESTETICA]: liveRow });
    await sanchezArranzAdapter.persistLead(esteticaRow, {
      SHEET_ID_SANCHEZ_ARRANZ: "sheet-1",
      GOOGLE_SA_JSON: sa,
    });

    const estetica = appendValues(calls, SANCHEZ_TAB_ESTETICA);
    expect(decodeURIComponent(appendCall(calls, SANCHEZ_TAB_ESTETICA).url)).toContain(
      `'${SANCHEZ_TAB_ESTETICA}'!A:F:append`,
    );
    const fecha = estetica[0];
    expect(fecha).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(estetica.slice(1, APP_PREFIX_LENGTH)).toEqual([
      "Victoria Diezonso Diez alonso",
      "34634223514",
      "diezalonsovictoria@gmail.com",
      "Quiero una valoración",
      "estetica",
    ]);
    expect(headerPuts(calls)).toHaveLength(0);
  });

  it("la fila bruta LEADS conserva su orden y no dispara PUT", async () => {
    const sa = await makeSaJson();
    const { calls } = mockSheets({ [SANCHEZ_TAB_ESTETICA]: LIVE_ESTETICA_ROW_1 });
    await sanchezArranzAdapter.persistLead(esteticaRow, {
      SHEET_ID_SANCHEZ_ARRANZ: "sheet-1",
      GOOGLE_SA_JSON: sa,
    });

    const raw = appendValues(calls, SANCHEZ_RAW_TAB);
    expect(raw).toEqual([
      raw[0],
      "Victoria Diezonso Diez alonso",
      "34634223514",
      "diezalonsovictoria@gmail.com",
      "estetica",
      "Quiero una valoración",
      "",
      "meta",
      "",
      "estetica",
      "",
      "",
    ]);
    expect(raw).toHaveLength(SANCHEZ_RAW_HEADER.length);
  });

  it("vuelta-cole conserva el default (append al final + PUT del header)", async () => {
    const calls: Call[] = [];
    const fetchFn = async (url: string, init?: RequestInit) => {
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
      if (method === "GET" && url.includes("/values/")) {
        return Response.json({ values: [LIVE_VUELTA_COLE_ROW_1] });
      }
      if (method === "PUT") return Response.json({});
      return Response.json({ updates: { updatedRange: "X!A2:X2" } });
    };

    await ensureHeaderAndAppend({
      fetchFn,
      accessToken: "tok-test",
      sheetId: "sheet-1",
      tab: SANCHEZ_TAB_VUELTA_COLE,
      header: [...SANCHEZ_VUELTA_COLE_HEADER],
      row: ["2026-10-21T15:06:34.499Z", "", "Ana Ruiz", "600111222", "ana@example.com"],
    });

    const appended = calls.find((c) => c.url.includes(":append"))!.values![0];
    // Comportamiento previo intacto: una celda más que el vivo y el valor de
    // "años" (vacío) al final, no bajo la columna "AÑOS " de la clínica.
    expect(appended).toHaveLength(LIVE_VUELTA_COLE_ROW_1.length + 1);
    expect(appended.slice(-1)).toEqual([""]);
    expect(appended[0]).toBe("2026-10-21T15:06:34.499Z");
    expect(appended[2]).toBe("Ana Ruiz");
    const puts = headerPuts(calls);
    expect(puts).toHaveLength(1);
    expect(puts[0].values![0]).toEqual([...LIVE_VUELTA_COLE_ROW_1, "años"]);
  });
});
