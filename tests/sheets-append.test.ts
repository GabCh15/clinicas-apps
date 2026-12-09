import { afterEach, describe, expect, it, vi } from "vitest";
import {
  goiAdapter,
  goiLeadsCells,
  GOI_LEADS_HEADER,
  GOI_SHEET_ID_DEFAULT,
  resetGoiFetch,
  setGoiFetch,
  type GoFetch,
} from "../functions/api/adapters/goi";
import { toColLetters } from "../functions/api/adapters/sheets";
import type { LeadRow } from "../functions/api/adapters/base";

/**
 * GOI escribe en UNA sola pestaña, `LEADS` (34 columnas, A..AH), y esta prueba
 * fija la MECÁNICA de la escritura: rango acotado al ancho vivo, alineación por
 * nombre contra la fila 1 real y un único append `USER_ENTERED`.
 */
const LEADS_WIDTH = GOI_LEADS_HEADER.length;

const row: LeadRow = {
  nombre: "María López",
  telefono: "+34612345678",
  email: "maria@example.com",
  horario: "tarde",
  consent: true,
  clinic: "goi",
  slug: "implantes",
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
  const filas: string[][] = [];
  const fn: GoFetch = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (url === "https://oauth2.googleapis.com/token") {
      if ((routes.tokenStatus ?? 200) !== 200)
        return new Response("no", { status: routes.tokenStatus });
      return Response.json({ access_token: "tok-test", expires_in: 3600 });
    }
    const decoded = decodeURIComponent(url);
    // Lectura del grid: cabecera + filas en UNA petición. Es la lectura con la
    // que el adaptador calcula la fila donde ancla la escritura.
    const gridRange = /[?&]ranges=([^&]+)/.exec(decoded)?.[1];
    if (decoded.includes("includeGridData") && gridRange) {
      const header = routes.headerValues?.[0] ?? [];
      const rowData = [header, ...filas].map((cells) => ({
        values: cells.map((cell) => ({ userEnteredValue: { stringValue: cell } })),
      }));
      return Response.json({ sheets: [{ properties: { title: "LEADS" }, data: [{ rowData }] }] });
    }
    if (url.includes("/values/") && (init?.method ?? "GET") === "GET") {
      return Response.json(
        routes.headerValues === undefined ? {} : { values: routes.headerValues },
      );
    }
    if ((init?.method ?? "GET") === "PUT") {
      if ((routes.sheetsStatus ?? 200) !== 200)
        return new Response("no", { status: routes.sheetsStatus });
      const rango = decoded.slice(decoded.indexOf("/values/") + "/values/".length).split("?")[0] ?? "";
      const fila = (JSON.parse(String(init!.body)) as { values: string[][] }).values[0];
      // Fila entera sobre `A{n}` = el alta anclada; cualquier otra cosa (una
      // celda, la fila 1) no es la escritura del alta.
      if (fila.length > 1 && /^'LEADS'!A\d+/.test(rango)) filas.push(fila);
      return Response.json({});
    }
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

/** Rango A1 de la URL de una escritura (`'LEADS'!A2:AH2`). */
function urlRange(call: Call): string {
  const decoded = decodeURIComponent(call.url);
  return decoded.slice(decoded.indexOf("/values/") + "/values/".length).split("?")[0] ?? "";
}

/**
 * La escritura del alta: el PUT ANCLADO sobre `A{n}:{últimaLetra}{n}`.
 *
 * El alta ya no usa `values:append`: en esta hoja Google elegía la columna de
 * arranque y dejaba la fila corrida una a la derecha. Ahora se escribe con PUT
 * sobre la fila calculada, empezando en A.
 */
function anchoredCall(calls: Call[]): Call {
  const anchored = calls.find(
    (c) => (c.init?.method ?? "GET") === "PUT" && /^'LEADS'!A\d+:A[A-Z]+\d+$/.test(urlRange(c)),
  );
  expect(anchored).toBeDefined();
  return anchored!;
}

function anchoredRow(calls: Call[]): string[] {
  return (JSON.parse(String(anchoredCall(calls).init?.body)) as { values: string[][] }).values[0];
}

/** PUT sobre la fila 1: la cabecera del dueño (no debe ocurrir). */
function headerPut(calls: Call[]): Call | undefined {
  return calls.find(
    (c) => (c.init?.method ?? "GET") === "PUT" && /^'LEADS'!A1:[A-Z]+1$/.test(urlRange(c)),
  );
}

afterEach(() => {
  resetGoiFetch();
  vi.unstubAllGlobals();
});

describe("sheets append (RED→GREEN)", () => {
  it("el ancho de la pestaña es el de LEADS: 34 columnas, A..AH", () => {
    expect(LEADS_WIDTH).toBe(34);
    expect(toColLetters(LEADS_WIDTH)).toBe("AH");
    expect(GOI_LEADS_HEADER[26]).toBe("");
    expect(GOI_LEADS_HEADER.at(-1)).toBe("UTM_TERM");
  });

  it("celdas por nombre: contacto, servicio, atribución y el resto vacío", () => {
    const cells = goiLeadsCells(row, "2026-10-15T00:00:00.000Z");
    expect(cells["FECHA"]).toBe("15/10/2026 02:00");
    expect(cells["NOMBRE"]).toBe("María López");
    expect(cells["TELEFONO"]).toBe("'+34612345678");
    expect(cells["EMAIL"]).toBe("maria@example.com");
    expect(cells["ORIGEN"]).toBe("Implantes");
    expect(cells["ID"]).toBe("lead-42");
    expect(cells["SLUG"]).toBe("implantes");
    expect(cells["UTM_SOURCE"]).toBe("meta");
    expect(cells["UTM_MEDIUM"]).toBe("cpc");
    expect(cells["UTM_CAMPAIGN"]).toBe("implantes-goi");
    // Ni una columna de la clínica en el mapa: no escribirlas es lo que las
    // deja para el equipo.
    for (const name of [
      "MOTIVO DE CONSULTA",
      "ESTADO",
      "ENVIO WHATSAPP",
      "INTENTO DE CONTACTO #1",
      "FECHA CITA",
      "¿AGENDADO?",
      "RECORDATORIO 24H",
      "¿ACUDIDO?",
      "¿COMPRÓ?",
      "FORMA DE PAGO",
      "OBSERVACIONES",
      "PRESUPUESTO (€)",
      "ACEPTADO (€)",
      "FACTURACIÓN (€)",
      "ANOTACIONES",
    ]) {
      expect(cells[name], name).toBeUndefined();
    }
  });

  it("defaults empty optionals: email/horario → '' y un ID derivado nunca vacío", () => {
    const minimal: LeadRow = {
      nombre: "A",
      telefono: "+34600111222",
      consent: true,
      clinic: "goi",
      utms: {},
    };
    const cells = goiLeadsCells(minimal);
    expect(cells["EMAIL"]).toBe("");
    expect(cells["DETALLE"]).toBe("");
    expect(cells["CAMPAÑA"]).toBe("");
    expect(cells["ID"]).toMatch(/^goi-[0-9a-f]{16}$/);
    // Sin slug no se inventa servicio: ORIGEN queda vacío.
    expect(cells["ORIGEN"]).toBe("");
  });

  it("throws PII-free errors for missing SA JSON / invalid JSON and uses the code default for SHEET_ID", async () => {
    const sa = await makeSaJson();
    // Default en código: sin SHEET_ID_GOI en env usa GOI_SHEET_ID_DEFAULT.
    const defaultCalls = mockFetch({ headerValues: [GOI_LEADS_HEADER] });
    await goiAdapter.persistLead(row, { GOOGLE_SA_JSON: sa });
    const defaultAnchored = anchoredCall(defaultCalls);
    expect(defaultAnchored.url).toContain(GOI_SHEET_ID_DEFAULT);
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

  it("authenticates via JWT grant and writes the row anchored in LEADS, scoped to A:AH", async () => {
    const sa = await makeSaJson();
    const calls = mockFetch({ headerValues: [GOI_LEADS_HEADER] });
    await goiAdapter.persistLead(
      row,
      { SHEET_ID_GOI: "sheet-123", GOOGLE_SA_JSON: sa },
    );
    const token = calls.find((c) => c.url === "https://oauth2.googleapis.com/token");
    expect(token).toBeDefined();
    expect(String(token!.init?.body)).toContain(
      "grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer",
    );
    const escritura = anchoredCall(calls);
    // La variable MANDA: si `SHEET_ID_GOI` está, la fila va a ESA hoja. Sin la
    // variable la escritura iría a la constante (ese caso se prueba justo
    // arriba). Antes esta prueba exigía lo contrario —que la constante mandara
    // aunque la variable estuviera—, que era el fallo silencioso: definir
    // `SHEET_ID_GOI` no cambiaba la hoja de GOI y sí la de otras clínicas.
    expect(escritura.url).toContain("sheet-123");
    // Anclada en A y acotada al ancho vivo: la fila no puede arrancar fuera de A.
    expect(urlRange(escritura)).toBe("'LEADS'!A2:AH2");
    // USER_ENTERED: la FECHA se guarda como fecha de verdad.
    expect(escritura.url).toContain("valueInputOption=USER_ENTERED");
    const values = anchoredRow(calls);
    expect(values).toHaveLength(LEADS_WIDTH);
    expect(values[GOI_LEADS_HEADER.indexOf("NOMBRE")]).toBe("María López");
    expect(values[GOI_LEADS_HEADER.indexOf("ORIGEN")]).toBe("Implantes");
    expect(values[GOI_LEADS_HEADER.indexOf("ID")]).toBe("lead-42");
    expect(values[GOI_LEADS_HEADER.indexOf("UTM_CAMPAIGN")]).toBe("implantes-goi");
  });

  it("no reescribe la cabecera del dueño cuando ya está completa", async () => {
    const sa = await makeSaJson();
    const calls = mockFetch({ headerValues: [GOI_LEADS_HEADER] });
    await goiAdapter.persistLead(row, { SHEET_ID_GOI: "sheet-123", GOOGLE_SA_JSON: sa });
    expect(headerPut(calls)).toBeUndefined();
  });

  it("fila 1 vacía: no hay columna donde alinear, así que el alta se corta", async () => {
    const sa = await makeSaJson();
    const calls = mockFetch({ headerValues: [] });
    await expect(
      goiAdapter.persistLead(row, { SHEET_ID_GOI: "sheet-123", GOOGLE_SA_JSON: sa }),
    ).rejects.toThrow(/sheets_header_mismatch:LEADS/);
    expect(calls.some((c) => c.url.includes(":append"))).toBe(false);
    expect(calls.some((c) => (c.init?.method ?? "GET") === "PUT")).toBe(false);
  });

  it("maps token/sheets non-2xx to PII-free sheets_* errors", async () => {
    const sa = await makeSaJson();
    const env = { SHEET_ID_GOI: "sheet-123", GOOGLE_SA_JSON: sa };
    mockFetch({ headerValues: [GOI_LEADS_HEADER], tokenStatus: 400 });
    await expect(goiAdapter.persistLead(row, env)).rejects.toThrow(/sheets_token_failed/);
    mockFetch({ headerValues: [GOI_LEADS_HEADER], sheetsStatus: 403 });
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
    const calls = mockFetch({ headerValues: [GOI_LEADS_HEADER] });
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
