/**
 * Ingesta consolidada `LEADS` de KP Dental: la fila se escribe con `values` en
 * un rango explícito que EMPIEZA EN A.
 *
 * Medición del 2026-11-08 en la hoja real: dos altas por el flujo de dos pasos
 * dejaron sus filas de `LEADS` empezando en la columna G y en la N, con la
 * cabecera viva correcta en A..M. La causa fue `values.append`: con la pestaña
 * ya ocupada, Google detecta "su" tabla y arranca la escritura fuera de A.
 *
 * Regla del repo (`docs/hojas-estandar.md`): nunca `values.append` en hojas del
 * dueño; la primera fila libre se calcula y la escritura es determinista.
 *
 * El fake reproduce la medición: un `values.append` sobre una pestaña con filas
 * corridas NO arranca en A (arranca en el borde izquierdo de la tabla detectada),
 * así que estas pruebas fallan con el código anterior y pasan con el nuevo.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  kpDentalAdapter,
  kpIngestaHeader,
  kpIngestaTab,
  resetKpDentalFetch,
  resolveKpLeadId,
  setKpDentalFetch,
} from "../functions/api/adapters/kp-dental";
import type { FetchLike } from "../functions/api/adapters/sheets";
import type { Env, LeadRow } from "../functions/api/adapters/base";

const SHEET_ID = "1rx9kyOhd6Rv8gg_BVhO3S5zvN95HYpCjwMK6C3nOE4U";
const CAMPAIGN_GID = 1016204799;
const INGESTA_GID = 741806622;
/** Instante fijo de entrada (10:20 UTC = 11:20 en Madrid). */
const FECHA = "2026-11-06T10:20:30.400Z";

/**
 * Id de campaña verificado en este repositorio: `campaigns/planes/goi-alineadores.yaml`
 * ("la campaña 120250361176390097") y su nombre leído de la API viva en
 * `tests/campana-dry-run.test.ts`. `CAMPAÑA` resuelve el nombre a partir del id,
 * así que el mismo id vale en cualquier clínica.
 */
const KNOWN_CAMPAIGN_ID = "120250361176390097";
const KNOWN_CAMPAIGN_LABEL = "GOI | ALINEADORES | ABO 15 | Landing | NOV2026";

const lead: LeadRow = {
  nombre: "AUDIT FIX moratalaz",
  telefono: "+34600330001",
  consent: true,
  clinic: "kp-dental",
  slug: "moratalaz",
  utms: { utm_source: "meta" },
};

/** Cabecera VIVA medida de `LEADS` (13 columnas, A..M). */
const LIVE_INGESTA_HEADER = [
  "ID",
  "FECHA ENTRADA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
  "SLUG",
  "UTM_SOURCE",
  "UTM_MEDIUM",
  "UTM_CAMPAIGN",
  "UTM_CONTENT",
  "UTM_TERM",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  "CAMPAÑA",
];

/** Cabecera de campaña (24 columnas A..X, la de la sede). */
const CAMPAIGN_HEADER = [
  "FECHA ENTRADA",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
  "CONTACTO WHATSAPP",
  "INTENTO CONTACTO #1",
];

/** Fila esperada: cada valor bajo su NOMBRE, del ancho de la cabecera del contrato. */
/** Fila esperada cuando la cabecera VIVA aún conserva la columna del motivo. */
function expectedRowConMotivo(): string[] {
  // La cabecera viva lleva el motivo (S20) antes de `CAMPAÑA`: la fila se
  // rellena por NOMBRE, así que ambas celdas viajan vacías en su posición.
  return [...expectedRow().slice(0, 11), "", ""];
}

function expectedRow(): string[] {
  return [
    resolveKpLeadId(lead), // ID
    FECHA, // FECHA ENTRADA (ISO cruda: la ingesta es la cola técnica)
    lead.nombre, // NOMBRE
    lead.telefono, // MÓVIL
    "", // EMAIL
    "moratalaz", // SLUG
    "meta", // UTM_SOURCE
    "", // UTM_MEDIUM
    "", // UTM_CAMPAIGN
    "", // UTM_CONTENT
    "", // UTM_TERM
    // CAMPAÑA: este lead no trae `utm_campaign`, así que no hay nombre legible
    // que mostrar y la celda viaja vacía (no hay id crudo que enseñar).
    "",
    // HORARIO ya no forma parte del contrato de ingesta (S20): el formulario de
    // KP no pregunta horario ni motivo, así que la columna se puede borrar.
  ];
}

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
  return JSON.stringify({ client_email: "test@proj.iam.gserviceaccount.com", private_key: pem });
}

/* -------------------------------------------------------------------------- *
 * Hoja en memoria: token, `spreadsheets.get` con grid data, `values` GET/PUT,
 * `values:batchUpdate`, `spreadsheets:batchUpdate` y `values:append`.
 * ------------------------------------------------------------------------ */

interface FakeTab {
  header: string[];
  /** Filas desde la fila 2 (pueden ser más angostas que la cabecera). */
  rows: string[][];
}

interface SheetCall {
  kind: "token" | "grid" | "values-get" | "values-update" | "values-append" | "values-put" | "batch-update";
  tab?: string;
  range?: string;
  method: string;
  url: string;
  body?: unknown;
}

function columnIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function gridRows(sheet: FakeTab): Array<{ values: Array<Record<string, unknown>> }> {
  const rows: Array<{ values: Array<Record<string, unknown>> }> = [
    { values: sheet.header.map((name) => (name ? { userEnteredValue: { stringValue: name } } : {})) },
  ];
  for (const values of sheet.rows) {
    const width = Math.max(sheet.header.length, values.length);
    const cells: Array<Record<string, unknown>> = [];
    for (let column = 0; column < width; column++) {
      const value = values[column];
      cells.push(value === undefined || value === "" ? {} : { userEnteredValue: { stringValue: value } });
    }
    rows.push({ values: cells });
  }
  return rows;
}

/**
 * Columna en la que Google arranca un `values.append`: el borde izquierdo de la
 * "tabla" que detecta. Con la pestaña ordenada empieza en A (0); con filas
 * corridas —lo medido en `LEADS`— arranca más a la derecha.
 */
function appendStartColumn(sheet: FakeTab): number {
  let min = Number.POSITIVE_INFINITY;
  for (const row of sheet.rows) {
    row.forEach((value, index) => {
      if (String(value ?? "").trim() !== "") min = Math.min(min, index);
    });
  }
  return Number.isFinite(min) ? min : 0;
}

function fakeSheets(tabs: Record<string, FakeTab>) {
  const calls: SheetCall[] = [];
  const gidByTab = new Map<string, number>([
    [kpIngestaTab(), INGESTA_GID],
    ["🟩 LEADS_MORATALAZ", CAMPAIGN_GID],
  ]);
  const tabByGid = new Map<number, string>([...gidByTab].map(([tab, gid]) => [gid, tab]));

  const writeRow = (sheet: FakeTab, sheetRow: number, startColumn: number, values: string[]) => {
    if (sheetRow === 1) {
      sheet.header = values;
      return;
    }
    while (sheet.rows.length < sheetRow - 1) sheet.rows.push([]);
    const row = sheet.rows[sheetRow - 2];
    while (row.length < startColumn + values.length) row.push("");
    values.forEach((value, index) => {
      row[startColumn + index] = value;
    });
  };

  const fetchFn: FetchLike = async (url, init) => {
    const method = init?.method ?? "GET";
    if (url === "https://oauth2.googleapis.com/token") {
      calls.push({ kind: "token", method, url });
      return Response.json({ access_token: "tok-test", expires_in: 3600 });
    }
    const decoded = decodeURIComponent(url);

    if (method === "GET" && decoded.includes("includeGridData=true")) {
      const rangeParam = /[?&]ranges=([^&]+)/.exec(decoded)?.[1] ?? "";
      const [tabRaw, a1] = rangeParam.split("!");
      const tab = tabRaw.replace(/^'|'$/g, "");
      calls.push({ kind: "grid", tab, range: a1, method, url: decoded });
      const sheet = tabs[tab];
      if (!sheet) return new Response("not found", { status: 404 });
      return Response.json({
        sheets: [
          {
            properties: { title: tab, sheetId: gidByTab.get(tab) ?? INGESTA_GID },
            data: [{ rowData: gridRows(sheet) }],
          },
        ],
      });
    }

    if (decoded.includes("/values:batchUpdate")) {
      const body = JSON.parse(String(init?.body)) as {
        data: Array<{ range: string; values: string[][] }>;
      };
      calls.push({ kind: "values-update", method, url: decoded, body });
      for (const entry of body.data) {
        const match = /^'(.+)'!([A-Z]+)(\d+)/.exec(entry.range);
        if (!match) return new Response("bad range", { status: 400 });
        const sheet = tabs[match[1]];
        if (!sheet) return new Response("not found", { status: 404 });
        writeRow(sheet, Number(match[3]), columnIndex(match[2]), entry.values[0]);
      }
      return Response.json({ spreadsheetId: SHEET_ID, responses: [] });
    }

    if (decoded.endsWith(":batchUpdate")) {
      const body = JSON.parse(String(init?.body)) as { requests: Array<Record<string, any>> };
      calls.push({ kind: "batch-update", method, url: decoded, body });
      for (const request of body.requests) {
        if (!request.updateCells) continue;
        const range = request.updateCells.range as {
          sheetId: number;
          startRowIndex: number;
          startColumnIndex: number;
        };
        const value = request.updateCells.rows[0].values[0].userEnteredValue.stringValue as string;
        const tab = tabByGid.get(range.sheetId);
        if (!tab || !tabs[tab]) return new Response("unknown sheet", { status: 400 });
        writeRow(tabs[tab], range.startRowIndex + 1, range.startColumnIndex, [value]);
      }
      return Response.json({ spreadsheetId: SHEET_ID, replies: [] });
    }

    const afterValues = decoded.slice(decoded.indexOf("/values/") + "/values/".length);
    const append = afterValues.includes(":append");
    const raw = append ? afterValues.slice(0, afterValues.indexOf(":append")) : afterValues.split("?")[0];
    const match = /^'?(.+?)'?!(.*)$/.exec(raw);
    const tab = match ? match[1] : raw;
    const range = match ? match[2] : "";
    const sheet = tabs[tab];

    if (append) {
      calls.push({
        kind: "values-append",
        tab,
        range,
        method,
        url: decoded,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      if (!sheet) return new Response("not found", { status: 404 });
      const row = (JSON.parse(String(init?.body)) as { values: string[][] }).values[0];
      // Escritura real de Google: donde detecta la tabla, no necesariamente en A.
      writeRow(sheet, sheet.rows.length + 2, appendStartColumn(sheet), row);
      return Response.json({ updates: { updatedRange: `'${tab}'!A${sheet.rows.length + 1}` } });
    }

    if (method === "PUT") {
      const body = JSON.parse(String(init?.body)) as { values: string[][] };
      calls.push({ kind: "values-put", tab, range, method, url: decoded, body });
      if (!sheet) return new Response("not found", { status: 404 });
      const first = Number(/[A-Z]+(\d+)/.exec(range)?.[1] ?? "1");
      const column = columnIndex(/^[A-Z]+/.exec(range)?.[0] ?? "A");
      body.values.forEach((values, offset) => writeRow(sheet, first + offset, column, values));
      return Response.json({});
    }

    calls.push({ kind: "values-get", tab, range, method, url: decoded });
    if (!sheet) return new Response("not found", { status: 404 });
    return Response.json({ values: sheet.header.length > 0 ? [sheet.header] : [] });
  };

  setKpDentalFetch(fetchFn);
  return { calls };
}

function ingestaCalls(calls: SheetCall[]): SheetCall[] {
  return calls.filter((call) => call.tab === kpIngestaTab());
}

function campaignTab(): FakeTab {
  return { header: [...CAMPAIGN_HEADER], rows: [] };
}

/** Fila vieja con menos columnas que la cabecera (la escribió una versión anterior). */
const FILA_VIEJA_ANGOSTA = ["2026-11-05T09:00:00.000Z", "Lead viejo", "600111222"];

async function run(tabs: Record<string, FakeTab>) {
  return runWith(lead, tabs);
}

async function runWith(row: LeadRow, tabs: Record<string, FakeTab>) {
  vi.useFakeTimers({ now: new Date(FECHA) });
  const sa = await makeSaJson();
  const env: Env = { SHEET_ID_KP_DENTAL: SHEET_ID, GOOGLE_SA_JSON: sa };
  const fake = fakeSheets(tabs);
  await kpDentalAdapter.persistLead(row, env);
  return fake;
}

afterEach(() => {
  resetKpDentalFetch();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("S4 · la fila de la ingesta `LEADS` empieza en A", () => {
  it("pestaña con filas corridas: escribe en A..M con `values` y sin `values.append`", async () => {
    const leads: FakeTab = {
      header: [...LIVE_INGESTA_HEADER],
      rows: [
        ["2026-11-06T16:46:03.147Z", "Gabriel Chaves", "573144202465", "", "kp-1bffcc6c7782aacd", "", "impl", "", "", "", "", "", "manana"],
        [],
        [],
        ["2026-11-07T11:46:38.630Z", "Laura", "602550280", "laura@example.com", "kp-18fde87e56ef81b5", "", "moratalaz"],
        // Las dos filas medidas el 2026-11-08: el append las dejó fuera de A.
        ["", "", "", "", "", "", "2026-11-08T02:14:58.991Z", "AUDIT FLUJO moratalaz", "34600110982", "", "kp-8e0aad023c636419", "", "moratalaz"],
        ["", "", "", "", "", "", "", "", "", "", "", "", "2026-11-08T02:15:07.434Z", "AUDIT FLUJO av-asturias"],
      ],
    };
    const tabs = { [kpIngestaTab()]: leads, "🟩 LEADS_MORATALAZ": campaignTab() };
    const { calls } = await run(tabs);

    const ingesta = ingestaCalls(calls);
    expect(ingesta.filter((call) => call.kind === "values-append")).toHaveLength(0);

    const writes = ingesta.filter((call) => call.kind === "values-put");
    expect(writes).toHaveLength(1);
    // Primera fila libre = debajo de la última ocupada (la 7) → A8.
    expect(writes[0].range).toBe("A8:M8");
    const written = leads.rows[6];
    expect(written.slice(0, LIVE_INGESTA_HEADER.length)).toEqual(expectedRowConMotivo());
    // Las filas viejas quedan intactas.
    expect(leads.rows[0][1]).toBe("Gabriel Chaves");
    expect(leads.rows[5][12]).toBe("2026-11-08T02:15:07.434Z");
  });

  it("filas viejas más angostas que la cabecera: la fila se alinea por NOMBRE desde A", async () => {
    const leads: FakeTab = { header: [...LIVE_INGESTA_HEADER], rows: [FILA_VIEJA_ANGOSTA] };
    const tabs = { [kpIngestaTab()]: leads, "🟩 LEADS_MORATALAZ": campaignTab() };
    const { calls } = await run(tabs);

    const ingesta = ingestaCalls(calls);
    expect(ingesta.filter((call) => call.kind === "values-append")).toHaveLength(0);
    // La fila vieja ocupa la 2: la nueva va justo debajo, en A3.
    expect(ingesta.find((call) => call.kind === "values-put")?.range).toBe("A3:M3");

    const written = leads.rows[1];
    expect(written).toHaveLength(LIVE_INGESTA_HEADER.length);
    expect(written).toEqual(expectedRowConMotivo());
    // Cada valor bajo su NOMBRE, no por posición del append.
    expect(written[0]).toBe(resolveKpLeadId(lead));
    expect(written[1]).toBe(FECHA);
    expect(written[2]).toBe(lead.nombre);
    expect(written[3]).toBe(lead.telefono);
    expect(written[5]).toBe("moratalaz");
    // La fila vieja sigue donde estaba.
    expect(leads.rows[0]).toEqual(FILA_VIEJA_ANGOSTA);
  });

  it("`CAMPAÑA`: nombre legible del id verificado y el id crudo si no se conoce", async () => {
    // Id verificado: la celda lleva el nombre legible, no el número opaco.
    const leads: FakeTab = { header: [...LIVE_INGESTA_HEADER], rows: [] };
    await runWith(
      { ...lead, utms: { ...lead.utms, utm_campaign: KNOWN_CAMPAIGN_ID } },
      { [kpIngestaTab()]: leads, "🟩 LEADS_MORATALAZ": campaignTab() },
    );

    const fila = leads.rows[0];
    expect(fila).toHaveLength(LIVE_INGESTA_HEADER.length);
    expect(fila[LIVE_INGESTA_HEADER.indexOf("UTM_CAMPAIGN")]).toBe(KNOWN_CAMPAIGN_ID);
    expect(fila[LIVE_INGESTA_HEADER.indexOf("CAMPAÑA")]).toBe(KNOWN_CAMPAIGN_LABEL);

    // Id que nadie puede verificar: la celda muestra el id crudo, nunca vacía.
    const desconocida: FakeTab = { header: [...LIVE_INGESTA_HEADER], rows: [] };
    await runWith(
      { ...lead, utms: { ...lead.utms, utm_campaign: "campana-x" } },
      { [kpIngestaTab()]: desconocida, "🟩 LEADS_MORATALAZ": campaignTab() },
    );

    const filaDesconocida = desconocida.rows[0];
    expect(filaDesconocida).toHaveLength(LIVE_INGESTA_HEADER.length);
    expect(filaDesconocida[LIVE_INGESTA_HEADER.indexOf("UTM_CAMPAIGN")]).toBe("campana-x");
    expect(filaDesconocida[LIVE_INGESTA_HEADER.indexOf("CAMPAÑA")]).toBe("campana-x");
  });

  it("presupuesto: UNA lectura de 2.000 filas como máximo y sin append", async () => {
    const leads: FakeTab = { header: [...LIVE_INGESTA_HEADER], rows: [FILA_VIEJA_ANGOSTA] };
    const tabs = { [kpIngestaTab()]: leads, "🟩 LEADS_MORATALAZ": campaignTab() };
    const { calls } = await run(tabs);

    const ingesta = ingestaCalls(calls);
    const reads = ingesta.filter((call) => call.kind === "grid");
    expect(reads).toHaveLength(1);
    expect(reads[0].range).toMatch(/^A1:[A-Z]+2000$/);
    expect(ingesta.filter((call) => call.kind === "values-append")).toHaveLength(0);
    expect(ingesta.length).toBeLessThanOrEqual(3);
  });

  it("upsert por ID: un reintento del mismo lead no escribe una segunda fila", async () => {
    const fila = expectedRow();
    const leads: FakeTab = { header: [...LIVE_INGESTA_HEADER], rows: [fila] };
    const tabs = { [kpIngestaTab()]: leads, "🟩 LEADS_MORATALAZ": campaignTab() };
    const { calls } = await run(tabs);

    const ingesta = ingestaCalls(calls);
    expect(ingesta.filter((call) => call.kind === "values-put")).toHaveLength(0);
    expect(ingesta.filter((call) => call.kind === "values-append")).toHaveLength(0);
    expect(leads.rows).toHaveLength(1);
    expect(leads.rows[0]).toEqual(fila);
  });

  it("PRESERVE: pestaña vacía → cabecera del contrato + fila, en UNA escritura", async () => {
    const leads: FakeTab = { header: [], rows: [] };
    const tabs = { [kpIngestaTab()]: leads, "🟩 LEADS_MORATALAZ": campaignTab() };
    const { calls } = await run(tabs);

    const ingesta = ingestaCalls(calls);
    expect(ingesta.filter((call) => call.kind === "values-append")).toHaveLength(0);
    const writes = ingesta.filter((call) => call.kind === "values-put");
    expect(writes).toHaveLength(1);
    expect(writes[0].range).toBe("A1:L2");
    expect(leads.header).toEqual(kpIngestaHeader());
    expect(leads.rows[0]).toEqual(expectedRow());
  });

  it("PRESERVE: cabecera sin una columna del contrato → no escribe y deja rastro", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const leads: FakeTab = {
      header: LIVE_INGESTA_HEADER.filter((name) => name !== "UTM_TERM"),
      rows: [],
    };
    const tabs = { [kpIngestaTab()]: leads, "🟩 LEADS_MORATALAZ": campaignTab() };
    const { calls } = await run(tabs);

    const ingesta = ingestaCalls(calls);
    expect(ingesta.filter((call) => call.kind === "values-put")).toHaveLength(0);
    expect(ingesta.filter((call) => call.kind === "values-append")).toHaveLength(0);
    expect(leads.rows).toHaveLength(0);
    expect(
      warn.mock.calls.some((args) => String(args[0]).includes("kp_dental_leads_ingesta_error")),
    ).toBe(true);
    expect(
      warn.mock.calls.some((args) => String(args[1]).includes("sheets_header_mismatch")),
    ).toBe(true);
  });
});
