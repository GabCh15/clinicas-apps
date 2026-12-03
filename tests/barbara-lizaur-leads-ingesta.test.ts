/**
 * Bárbara Lizaur: una sola pestaña de leads (`LEADS`, 34 columnas).
 *
 * Antes cada lead se repartía entre la pestaña de campaña (`LEADS_IMPLANTES`) y
 * una consolidada técnica de 12 columnas, y la fila se colocaba por POSICIÓN:
 * con una fila 1 de 34 columnas, `FECHA ENTRADA` o `MÓVIL` no existen y el dato
 * se pierde o se corre de columna.
 *
 * Decisiones que fijan estas pruebas:
 * - La ÚNICA escritura es `LEADS` (S1); `LEADS_IMPLANTES` queda congelada como
 *   histórico y no recibe ni una llamada (S3).
 * - Cada valor cae bajo el NOMBRE de su columna en la fila 1 viva, a través del
 *   alias que traduce el vocabulario viejo (S2). Una columna que la fila necesita
 *   y la hoja no declara corta la escritura (`sheets_header_mismatch`) en vez de
 *   inventar una posición.
 * - La fila nueva lleva el bloque técnico (`ID`, `SLUG`, `UTM_*`) que antes
 *   llenaba la ingesta, y `ESTADO` nace en `NUEVO`.
 * - Las columnas de la clínica (intentos, presupuesto, `¿COMPRÓ?`…) son del
 *   dueño: la app no las escribe (S4).
 *
 * El fetch está simulado: ninguna prueba toca una hoja real.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BARBARA_LIZAUR_SHEET_HEADER,
  barbaraLizaurAdapter,
  leadRowToAppendValues,
  resetBarbaraLizaurFetch,
  setBarbaraLizaurFetch, resumenNavidad,
} from "../functions/api/adapters/barbara-lizaur";
import { updateRangeValues, type FetchLike } from "../functions/api/adapters/sheets";
import type { Env, LeadRow } from "../functions/api/adapters/base";
import { handleLeadRequest } from "../functions/api/lead";

const SHEET_ID = "1tRX9rQcv_PAuEDti8ulGhbRnqq0JSPW1qVld-7KXqF0";
/** Pestaña histórica: congelada, la app ya no le escribe (S3). */
const CAMPAIGN_TAB = "LEADS_IMPLANTES";
/** La ÚNICA pestaña de leads de la clínica (S1). */
const INGESTA_TAB = "LEADS";
const VUELTA_COLE_TAB = "Vuelta_Cole";

/** Instante fijo de entrada: 10:20 UTC = 11:20 en Madrid (noviembre, CET). */
const FECHA = "2026-11-06T10:20:30.400Z";
const FECHA_LEGIBLE = "06/11/2026 11:20";

/** Fila 1 viva de la pestaña histórica congelada `LEADS_IMPLANTES` (no se le escribe). */
const LIVE_CAMPAIGN_HEADER = [
  "FECHA ENTRADA",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
  "CONTACTO WHATSAPP",
  "INTENTO CONTACTO #1",
  "INTENTO CONTACTO #2",
];

/** Fila 1 VIVA de `LEADS` (34 columnas, leída de la hoja el 2/12/2026). */
const LEADS_HEADER = [
  "FECHA", "MOTIVO DE CONSULTA", "NOMBRE", "TELEFONO", "EMAIL", "ORIGEN", "CAMPAÑA", "DETALLE",
  "INTENTO DE CONTACTO #1", "INTENTO DE CONTACTO #2", "INTENTO DE CONTACTO #3",
  "INTENTO DE CONTACTO #4", "ENLACE WHATSAPP", "FECHA CITA", "¿AGENDADO?",
  "RECORDATORIO DE ASISTENCIA 24H", "RECORDATORIO DE ASISTENCIA 3H", "¿ACUDIÓ?", "¿COMPRÓ?",
  "¿COMPRÓ MÁS?", "OBSERVACIONES", "PRESUPUESTO (€)", "ACEPTADO (€)", "FACTURACIÓN (€)",
  "ESTADO", "OBSERVACIONES POST PRESUPUESTO", "ACTUALIZACIÓN SEMANAL", "ID", "SLUG",
  "UTM_SOURCE", "UTM_MEDIUM", "UTM_CAMPAIGN", "UTM_CONTENT", "UTM_TERM",
];

/** Índice de una columna en la cabecera de 34: las pruebas nunca usan posiciones fijas. */
const colIndex = (name: string) => LEADS_HEADER.indexOf(name);

/** Columnas de la CLÍNICA (S4): la app no las escribe.
 * (`ENLACE WHATSAPP` no está aquí: es el alias de `CONTACTO WHATSAPP`.) */
const CLINIC_COLUMNS = [
  "INTENTO DE CONTACTO #1", "INTENTO DE CONTACTO #2", "INTENTO DE CONTACTO #3",
  "INTENTO DE CONTACTO #4", "FECHA CITA", "¿AGENDADO?", "RECORDATORIO DE ASISTENCIA 24H",
  "RECORDATORIO DE ASISTENCIA 3H", "¿ACUDIÓ?", "¿COMPRÓ?", "¿COMPRÓ MÁS?", "OBSERVACIONES",
  "PRESUPUESTO (€)", "ACEPTADO (€)", "FACTURACIÓN (€)", "OBSERVACIONES POST PRESUPUESTO",
  "ACTUALIZACIÓN SEMANAL",
];

/** Fila del ancho de la cabecera con los valores dados por NOMBRE de columna. */
function rowOf(values: Record<string, string>): string[] {
  const row = LEADS_HEADER.map(() => "");
  for (const [name, value] of Object.entries(values)) row[colIndex(name)] = value;
  return row;
}

const LEAD: LeadRow = {
  nombre: "Ana Pérez",
  telefono: "+34667257944",
  email: "ana@example.com",
  consent: true,
  clinic: "barbara-lizaur",
  slug: "implantes",
  utms: { utm_source: "meta", utm_campaign: "campana-x" },
};

const OTHER_LEAD: LeadRow = {
  nombre: "Luis Gómez",
  telefono: "+34600111222",
  consent: true,
  clinic: "barbara-lizaur",
  slug: "implantes",
  utms: { utm_source: "google" },
};

/* -------------------------------------------------------------------------- *
 * Hoja en memoria: token, títulos, addSheet, grid, `values` GET/PUT y append.
 * ------------------------------------------------------------------------ */

interface FakeTab {
  header: string[];
  rows: string[][];
}

type CallKind = "token" | "titles" | "add-sheet" | "grid" | "values-get" | "values-put" | "values-append";

interface SheetCall {
  kind: CallKind;
  tab?: string;
  range?: string;
  valueInputOption?: string;
  body?: unknown;
  url: string;
}

function fakeSheets(tabs: Record<string, FakeTab>) {
  const calls: SheetCall[] = [];
  let nextGid = 500;

  /**
   * Google resuelve el nombre de pestaña de un rango SIN distinguir mayúsculas:
   * el fake hace lo mismo para no bendecir un nombre mal escrito en el código
   * (la aserción de la pestaña viva va aparte).
   */
  const resolveTab = (name: string): FakeTab | undefined => {
    const key = Object.keys(tabs).find((title) => title.toLowerCase() === name.toLowerCase());
    return key ? tabs[key] : undefined;
  };

  const writeCells = (sheet: FakeTab, sheetRow: number, startColumn: number, values: string[]) => {
    if (sheetRow === 1) {
      sheet.header = [...values];
      return;
    }
    while (sheet.rows.length < sheetRow - 1) sheet.rows.push([]);
    const row = sheet.rows[sheetRow - 2];
    while (row.length < startColumn + values.length) row.push("");
    values.forEach((value, index) => {
      row[startColumn + index] = value;
    });
  };

  /** Última fila con contenido (1 = sólo cabecera). */
  const lastContentRow = (sheet: FakeTab): number => {
    let last = sheet.header.some((name) => String(name ?? "").trim() !== "") ? 1 : 0;
    sheet.rows.forEach((row, index) => {
      if (row.some((cell) => String(cell ?? "").trim() !== "")) last = index + 2;
    });
    return last;
  };

  const fetchFn: FetchLike = async (url, init) => {
    const method = init?.method ?? "GET";
    if (url === "https://oauth2.googleapis.com/token") {
      calls.push({ kind: "token", url });
      return Response.json({ access_token: "tok-test", expires_in: 3600 });
    }
    const decoded = decodeURIComponent(url);

    // Metadatos: sólo los títulos de las pestañas vivas.
    if (method === "GET" && decoded.includes("fields=sheets.properties.title")) {
      calls.push({ kind: "titles", url: decoded });
      return Response.json({
        sheets: Object.keys(tabs).map((title) => ({ properties: { title } })),
      });
    }

    // `spreadsheets.batchUpdate` (addSheet): `LEADS` nace por código.
    if (method === "POST" && decoded.endsWith(":batchUpdate")) {
      const body = JSON.parse(String(init?.body)) as {
        requests: Array<{ addSheet?: { properties?: { title?: string } } }>;
      };
      calls.push({ kind: "add-sheet", url: decoded, body });
      for (const request of body.requests) {
        const title = request.addSheet?.properties?.title;
        if (typeof title !== "string") continue;
        tabs[title] = { header: [], rows: [] };
        nextGid += 1;
      }
      return Response.json({ spreadsheetId: SHEET_ID, replies: [] });
    }

    // Lectura del grid (cabecera + filas) de UNA pestaña.
    if (method === "GET" && decoded.includes("includeGridData=true")) {
      const rangeParam = /[?&]ranges=([^&]+)/.exec(decoded)?.[1] ?? "";
      const tab = rangeParam.split("!")[0].replace(/^'|'$/g, "");
      calls.push({ kind: "grid", tab, range: rangeParam.split("!")[1], url: decoded });
      const sheet = resolveTab(tab);
      // Google real: un rango sobre una pestaña inexistente devuelve 400.
      if (!sheet) return new Response("Unable to parse range", { status: 400 });
      const rowData: Array<{ values: Array<Record<string, unknown>> }> = [
        {
          values: sheet.header.map((name) =>
            name ? { userEnteredValue: { stringValue: name } } : {},
          ),
        },
        ...sheet.rows.map((row) => ({
          values: row.map((cell) =>
            String(cell ?? "") === "" ? {} : { userEnteredValue: { stringValue: cell } },
          ),
        })),
      ];
      return Response.json({
        sheets: [{ properties: { title: tab }, data: [{ rowData }] }],
      });
    }

    const afterValues = decoded.includes("/values/")
      ? decoded.slice(decoded.indexOf("/values/") + "/values/".length)
      : "";
    const option = /[?&]valueInputOption=([A-Z_]+)/.exec(decoded)?.[1];

    if (afterValues.includes(":append")) {
      const raw = afterValues.slice(0, afterValues.indexOf(":append"));
      const tab = raw.split("!")[0].replace(/^'|'$/g, "");
      const body = JSON.parse(String(init?.body)) as { values: string[][] };
      calls.push({ kind: "values-append", tab, valueInputOption: option, body, url: decoded });
      const sheet = resolveTab(tab);
      if (!sheet) return new Response("not found", { status: 404 });
      writeCells(sheet, lastContentRow(sheet) + 1, 0, body.values[0]);
      return Response.json({ updates: { updatedRange: `'${tab}'!A${lastContentRow(sheet)}` } });
    }

    if (!afterValues) return new Response("unsupported", { status: 400 });

    const raw = afterValues.split("?")[0];
    const tab = raw.split("!")[0].replace(/^'|'$/g, "");
    const range = raw.split("!")[1] ?? "";
    const sheet = resolveTab(tab);

    if (method === "PUT") {
      const body = JSON.parse(String(init?.body)) as { values: string[][] };
      calls.push({ kind: "values-put", tab, range, valueInputOption: option, body, url: decoded });
      // Google real: escribir en una pestaña inexistente devuelve 400.
      if (!sheet) return new Response("Unable to parse range", { status: 400 });
      const start = /^([A-Z]+)(\d+)/.exec(range);
      const first = Number(start?.[2] ?? "1");
      const column = [...(start?.[1] ?? "A")].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0) - 1;
      body.values.forEach((values, offset) => writeCells(sheet, first + offset, column, values));
      return Response.json({});
    }

    calls.push({ kind: "values-get", tab, range, valueInputOption: option, url: decoded });
    if (!sheet) return new Response("Unable to parse range", { status: 400 });
    return Response.json({ values: sheet.header.length > 0 ? [sheet.header] : [] });
  };

  setBarbaraLizaurFetch(fetchFn);
  return { calls, tabs };
}

async function makeSaJson(): Promise<string> {
  const pair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const der = await crypto.subtle.exportKey("pkcs8", pair.privateKey);
  const b64 = Buffer.from(der).toString("base64");
  const pem = `-----BEGIN PRIVATE KEY-----\n${b64.match(/.{1,64}/g)!.join("\n")}\n-----END PRIVATE KEY-----\n`;
  return JSON.stringify({
    client_email: "test@proj.iam.gserviceaccount.com",
    private_key: pem,
  });
}

function campaignTab(rows: string[][] = []): FakeTab {
  return { header: [...LIVE_CAMPAIGN_HEADER], rows };
}

function leadsTab(rows: string[][] = []): FakeTab {
  return { header: [...LEADS_HEADER], rows };
}

/** Hoja como está hoy en vivo: las pestañas reales del dueño. */
function liveTabs(): Record<string, FakeTab> {
  return {
    [INGESTA_TAB]: leadsTab(),
    [CAMPAIGN_TAB]: campaignTab(),
    [VUELTA_COLE_TAB]: { header: ["FECHA ENTRADA", "NOMBRE", "MÓVIL", "CURSO"], rows: [] },
  };
}

async function sheetEnv(extra: Env = {}): Promise<Env> {
  return { SHEET_ID_BARBARA_LIZAUR: SHEET_ID, GOOGLE_SA_JSON: await makeSaJson(), ...extra };
}

async function run(lead: LeadRow, tabs: Record<string, FakeTab>, envExtra: Env = {}) {
  vi.useFakeTimers({ now: new Date(FECHA) });
  const fake = fakeSheets(tabs);
  await barbaraLizaurAdapter.persistLead(lead, await sheetEnv(envExtra));
  return fake;
}

afterEach(() => {
  resetBarbaraLizaurFetch();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("Navidad guarda el contacto y completa la misma fila antes de elegir el gracias", async () => {
  const tabs = liveTabs();
  fakeSheets(tabs);
  const env = { GOOGLE_SA_JSON: await makeSaJson() };
  const contact = { ...LEAD, slug: "navidad", step: 1 };
  const initialRows = tabs[INGESTA_TAB].rows.length;

  const first = await handleLeadRequest(contact, env, barbaraLizaurAdapter);
  expect(first).toMatchObject({ status: 200, json: { ok: true, redirect: "/navidad-preguntas", lead_id: expect.any(String) } });
  const leadId = String(first.json.lead_id);
  expect(tabs[INGESTA_TAB].rows).toHaveLength(initialRows + 1);
  // El marcador del paso 2 vive en `DETALLE` (columna H): `MOTIVO DE CONSULTA`
  // es de la clínica y la app no escribe ahí.
  const colDetalle = tabs[INGESTA_TAB].header.indexOf("DETALLE");
  expect(tabs[INGESTA_TAB].rows.at(-1)?.[colDetalle]).toContain("Pendiente de responder");

  const second = { ...contact, step: 2, lead_id: leadId, forma_pago: "mensualidades", nomina: "si" };
  const incomplete = await handleLeadRequest(second, env, barbaraLizaurAdapter);
  expect(incomplete.status).toBe(400);

  const scenarios = [
    ["menos-150", "/gracias-financiacion?lead_ok=1"],
    ["150-400", "/gracias?lead_ok=1"],
  ];
  for (const [cuota, redirect] of scenarios) {
    const result = await handleLeadRequest(
      { ...second, cuota_mensual: cuota, situacion: `Cuota: ${cuota}` },
      env,
      barbaraLizaurAdapter,
    );
    expect(result).toEqual({ status: 200, json: { ok: true, redirect } });
    expect(tabs[INGESTA_TAB].rows).toHaveLength(initialRows + 1);
    expect(tabs[INGESTA_TAB].rows.at(-1)?.[colDetalle]).toContain(`Cuota: ${cuota}`);
  }
});

import { barbaraLizaurQuePide, barbaraLizaurWhatsappFormula } from "../functions/api/adapters/barbara-lizaur";
describe("Bárbara Lizaur · la fila de LEADS se alinea por NOMBRE en la hoja viva", () => {
  it("el vocabulario viejo sigue declarado: los alias lo traducen a la fila 1 viva", () => {
    expect([...BARBARA_LIZAUR_SHEET_HEADER]).toEqual([
      "FECHA ENTRADA",
      "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
      "NOMBRE",
      "MÓVIL",
      "EMAIL",
    ]);
    // La fila que se escribe tiene el ancho declarado: nada de columnas de más.
    expect(leadRowToAppendValues(LEAD, FECHA)).toHaveLength(BARBARA_LIZAUR_SHEET_HEADER.length);
    // Sin columna de campaña: la atribución vive en el bloque técnico (`UTM_CAMPAIGN`).
    expect([...BARBARA_LIZAUR_SHEET_HEADER]).not.toContain("CAMPAÑA");
    expect([...BARBARA_LIZAUR_SHEET_HEADER]).not.toContain("FECHA");
  });

  it("los valores caen bajo el NOMBRE de cada columna de la cabecera de 34", async () => {
    const tabs = liveTabs();
    const { calls } = await run(LEAD, tabs);

    // La fila 1 viva queda BYTE A BYTE igual: no se reescribe ni se amplía.
    expect(tabs[INGESTA_TAB].header).toEqual(LEADS_HEADER);
    expect(calls.some((call) => call.kind === "values-put" && /^A1:/.test(call.range ?? ""))).toBe(false);

    const nueva = tabs[INGESTA_TAB].rows[0];
    expect(nueva).toHaveLength(LEADS_HEADER.length);
    // `FECHA ENTRADA` → `FECHA`: legible (`dd/mm/aaaa hh:mm`), no ISO.
    expect(nueva[colIndex("FECHA")]).toBe(FECHA_LEGIBLE);
    // `HORARIO PARA LLAMAR / MOTIVO DE CONSULTA` → `MOTIVO DE CONSULTA`.
    expect(nueva[colIndex("MOTIVO DE CONSULTA")]).toBe("");
    expect(nueva[colIndex("NOMBRE")]).toBe(LEAD.nombre);
    // `MÓVIL` → `TELEFONO`, con el `+` intacto.
    expect(nueva[colIndex("TELEFONO")]).toBe(LEAD.telefono);
    expect(nueva[colIndex("EMAIL")]).toBe(LEAD.email);
    // El desplegable de la hoja no admite NUEVO: escribirlo es perderlo, así
    // que la app no toca el estado. Lo pone la clínica.
    expect(nueva[colIndex("ESTADO")]).toBe("");
    // El bloque técnico que antes llenaba la ingesta viaja en la misma fila.
    expect(nueva[colIndex("ID")]).toMatch(/^bl-[0-9a-f]{16}$/);
    expect(nueva[colIndex("SLUG")]).toBe("implantes");
    expect(nueva[colIndex("UTM_CAMPAIGN")]).toBe("campana-x");
    // `CAMPAÑA` (G) la rellena la app: es la misma atribución que antes sólo
    // vivía en la pestaña técnica, y la clínica necesita ver de qué anuncio vino.
    expect(nueva[colIndex("CAMPAÑA")]).toBe("campana-x");
    // Las columnas de la clínica no se escriben: quedan vacías en el alta (S4).
    for (const nombre of CLINIC_COLUMNS) expect(nueva[colIndex(nombre)]).toBe("");

    // UNA fila completa en UNA petición: no hay escrituras por columna, así que
    // ningún rango de una columna de la clínica aparece.
    const escrituras = calls.filter((call) => call.kind === "values-put" || call.kind === "values-append");
    // La fila entera en UNA petición. El enlace de WhatsApp lo pone la hoja.
    // Solo las columnas de la app, agrupadas. Nunca la fila entera: la M es la
    // fórmula del enlace y las de la clínica no se tocan.
    expect(escrituras.every((call) => call.tab === INGESTA_TAB)).toBe(true);
    expect(escrituras.some((call) => /^Md/.test(String(call.range)))).toBe(false);
    expect(tabs[INGESTA_TAB].rows).toHaveLength(1);
    // La pestaña histórica no recibe ni una llamada.
    expect(calls.every((call) => call.tab !== CAMPAIGN_TAB)).toBe(true);
    expect(tabs[CAMPAIGN_TAB].rows).toHaveLength(0);
  });
});

describe("Bárbara Lizaur · una sola pestaña LEADS", () => {
  it("crea `LEADS` con la cabecera de 34 columnas si falta y escribe la fila", async () => {
    const tabs: Record<string, FakeTab> = { ...liveTabs() };
    delete tabs[INGESTA_TAB];
    const { calls } = await run(LEAD, tabs);

    // Se crea por código: UNA petición addSheet con el nombre de la pestaña.
    const creadas = calls.filter((call) => call.kind === "add-sheet");
    expect(creadas).toHaveLength(1);
    expect(JSON.stringify(creadas[0].body)).toContain(`"title":"${INGESTA_TAB}"`);

    // Nace con la cabecera de destino: la fila se alinea por nombre.
    expect(tabs[INGESTA_TAB].header).toEqual(LEADS_HEADER);
    expect(tabs[INGESTA_TAB].rows[0][colIndex("NOMBRE")]).toBe(LEAD.nombre);
    expect(tabs[INGESTA_TAB].rows[0][colIndex("TELEFONO")]).toBe(LEAD.telefono);
  });

  it("escribe el móvil como TEXTO exacto (el `+` no se pierde)", async () => {
    const tabs = liveTabs();
    const { calls } = await run(LEAD, tabs);

    const escrituras = calls.filter(
      (call) => call.kind === "values-put" && call.tab === INGESTA_TAB,
    );
    // Un tramo o varios, todos en RAW: el +34 sobrevive.
    expect(escrituras.length).toBeGreaterThanOrEqual(1);
    expect(escrituras.every((call) => call.valueInputOption === "RAW")).toBe(true);
    expect(escrituras[0].valueInputOption).toBe("RAW");
    // RAW: la hoja guarda el string, no reinterpreta `+34…` como número/fórmula.
    expect(escrituras[0].valueInputOption).toBe("RAW");
    expect(tabs[INGESTA_TAB].rows[0][colIndex("TELEFONO")]).toBe("+34667257944");
  });

  it("no recrea `LEADS` si ya existe: escribe la fila debajo de la última", async () => {
    const filaPrevia = rowOf({ NOMBRE: "Lead previo", TELEFONO: "+34600000000", ID: "bl-0000000000000000" });
    const tabs = { ...liveTabs(), [INGESTA_TAB]: leadsTab([filaPrevia]) };
    const { calls } = await run(LEAD, tabs);

    expect(calls.filter((call) => call.kind === "add-sheet")).toHaveLength(0);
    expect(tabs[INGESTA_TAB].header).toEqual(LEADS_HEADER);
    expect(tabs[INGESTA_TAB].rows).toHaveLength(2);
    // La fila previa del dueño de la pestaña sigue intacta.
    expect(tabs[INGESTA_TAB].rows[0]).toEqual(filaPrevia);
    expect(tabs[INGESTA_TAB].rows[1][colIndex("NOMBRE")]).toBe(LEAD.nombre);
    expect(
      calls.find((call) => call.kind === "values-put" && call.tab === INGESTA_TAB)?.range,
    ).toMatch(/^A3:/);
  });

  it("una fila por lead y una sola escritura: el ID determinista evita duplicados", async () => {
    const tabs = liveTabs();
    await run(LEAD, tabs);
    await run(OTHER_LEAD, tabs);

    expect(tabs[INGESTA_TAB].rows).toHaveLength(2);
    expect(tabs[CAMPAIGN_TAB].rows).toHaveLength(0);

    // El ID de cada lead es estable y distinto: reintentar el alta no duplica.
    const ids = tabs[INGESTA_TAB].rows.map((row) => row[colIndex("ID")]);
    expect(new Set(ids).size).toBe(2);
    await run(LEAD, tabs);
    expect(tabs[INGESTA_TAB].rows).toHaveLength(2);
    expect(tabs[INGESTA_TAB].rows[0][colIndex("ID")]).toBe(ids[0]);

    // El ID que llega en el lead se respeta tal cual (es EL id del lead).
    const conId = { ...liveTabs() };
    await run({ ...LEAD, lead_id: "L-42" }, conId);
    expect(conId[INGESTA_TAB].rows[0][colIndex("ID")]).toBe("L-42");
  });

  it("una cabecera sin TELEFONO igual guarda el lead: el resto de columnas entra", async () => {
    const header = LEADS_HEADER.filter((name) => name !== "TELEFONO");
    const tabs = { ...liveTabs(), [INGESTA_TAB]: { header, rows: [] } };
    const fake = fakeSheets(tabs);
    vi.useFakeTimers({ now: new Date(FECHA) });

    // Perder la columna no puede costar el paciente: se escribe todo lo que la
    // hoja declara y el aviso queda en el log.
    await barbaraLizaurAdapter.persistLead(LEAD, await sheetEnv());

    expect(tabs[INGESTA_TAB].rows).toHaveLength(1);
    const fila = tabs[INGESTA_TAB].rows[0];
    expect(fila[header.indexOf("NOMBRE")]).toBe(LEAD.nombre);
    expect(fila[header.indexOf("EMAIL")]).toBe(LEAD.email);
    expect(fila[header.indexOf("ID")]).toMatch(/^bl-[0-9a-f]{16}$/);
    // Y el móvil no se cuela en la celda de al lado.
    expect(fila).not.toContain(LEAD.telefono);
    expect(tabs[CAMPAIGN_TAB].rows).toHaveLength(0);
  });
});

describe("Bárbara Lizaur · PRESERVE", () => {
  it("las columnas del dueño no se tocan: la fila nueva las deja vacías y conservan sus datos", async () => {
    const filaDelDueno = rowOf({
      NOMBRE: "Lead previo",
      "INTENTO DE CONTACTO #1": "Llamado 04/11",
      "¿COMPRÓ?": "Sí",
    });
    const tabs = { ...liveTabs(), [INGESTA_TAB]: leadsTab([filaDelDueno]) };
    await run(LEAD, tabs);

    expect(tabs[INGESTA_TAB].header).toEqual(LEADS_HEADER);
    expect(tabs[INGESTA_TAB].rows[0]).toEqual(filaDelDueno);
    const nueva = tabs[INGESTA_TAB].rows[1];
    expect(nueva[colIndex("INTENTO DE CONTACTO #1")]).toBe("");
    expect(nueva[colIndex("¿COMPRÓ?")]).toBe("");
  });

  it("no escribe en `Vuelta_Cole`: ese flujo y su adaptador no cambian", async () => {
    const tabs = liveTabs();
    const { calls } = await run(LEAD, tabs);

    expect(calls.every((call) => call.tab !== VUELTA_COLE_TAB)).toBe(true);
    expect(tabs[VUELTA_COLE_TAB].rows).toHaveLength(0);
    expect(tabs[VUELTA_COLE_TAB].header).toEqual(["FECHA ENTRADA", "NOMBRE", "MÓVIL", "CURSO"]);
  });

  it("SHEETS_MOCK=1 sigue siendo un stub: cero peticiones a Google", async () => {
    const tabs = liveTabs();
    const { calls } = await run(LEAD, tabs, { SHEETS_MOCK: "1" });

    expect(calls).toHaveLength(0);
    expect(tabs[INGESTA_TAB].rows).toHaveLength(0);
    expect(tabs[CAMPAIGN_TAB].rows).toHaveLength(0);
  });

  it("`updateRangeValues` sigue mandando USER_ENTERED cuando no se le pide otro modo", async () => {
    const seen: string[] = [];
    const fetchFn: FetchLike = async (url) => {
      seen.push(decodeURIComponent(url));
      return Response.json({});
    };
    await updateRangeValues({
      fetchFn,
      accessToken: "tok-test",
      sheetId: SHEET_ID,
      range: "'X'!A1:B1",
      values: [["a", "b"]],
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain("valueInputOption=USER_ENTERED");
  });
});

describe("BL · la fila de Navidad dice qué respondió el paciente", () => {
  // Antes la columna de motivo decía sólo «Preguntas completadas»: el paso 2
  // manda campos cerrados y la clínica se quedaba sin saber si el paciente
  // podía pagar, que es justo para lo que existe el segundo paso.
  it("mensualidades con nómina y cuota", () => {
    expect(
      resumenNavidad({ forma_pago: "mensualidades", nomina: "si", cuota_mensual: "150-400" } as never),
    ).toBe("Forma de pago: Mensualidades\nNómina o aval: Sí\nCuota: 150-400 €/mes");
  });

  it("pago único", () => {
    expect(resumenNavidad({ forma_pago: "pago-unico" } as never)).toBe("Forma de pago: Pago único");
  });

  it("ahora no puede", () => {
    expect(resumenNavidad({ forma_pago: "ahora-no" } as never)).toBe("Forma de pago: Ahora no puede");
  });

  it("sin respuesta no inventa", () => {
    expect(resumenNavidad({} as never)).toBe("Preguntas completadas");
  });
});

describe("BL · el enlace de WhatsApp se escribe como fórmula", () => {
  it("lleva el número del paciente, con punto y coma (locale de la hoja)", () => {
    expect(barbaraLizaurWhatsappFormula("+34667257944")).toBe(
      `=HYPERLINK("https://wa.me/34667257944";"ENLACE WHATSAPP")`,
    );
  });

  it("un móvil de nueve cifras se completa con el 34", () => {
    expect(barbaraLizaurWhatsappFormula("667257944")).toContain("wa.me/34667257944");
  });
});

describe("BL · el respaldo guarda lo que llega, no lo que pone la clínica", () => {
  it("copia la fila a LEADS_BACKUP con las columnas de la app", async () => {
    const tabs = liveTabs();
    tabs["LEADS_BACKUP"] = { header: [...LEADS_HEADER], rows: [] };
    fakeSheets(tabs);
    vi.useFakeTimers({ now: new Date(FECHA) });

    await barbaraLizaurAdapter.persistLead(LEAD, await sheetEnv());

    const respaldo = tabs["LEADS_BACKUP"].rows;
    expect(respaldo).toHaveLength(1);
    expect(respaldo[0][LEADS_HEADER.indexOf("NOMBRE")]).toBe(LEAD.nombre);
    expect(respaldo[0][LEADS_HEADER.indexOf("ID")]).toMatch(/^bl-[0-9a-f]{16}$/);
    // Nada de lo que escribe la clínica llega al respaldo.
    for (const nombre of CLINIC_COLUMNS) {
      expect(respaldo[0][LEADS_HEADER.indexOf(nombre)] ?? "").toBe("");
    }
  });

  it("si la pestaña no existe, el lead entra igual", async () => {
    const tabs = liveTabs();
    delete tabs["LEADS_BACKUP"];
    fakeSheets(tabs);
    vi.useFakeTimers({ now: new Date(FECHA) });

    await barbaraLizaurAdapter.persistLead(LEAD, await sheetEnv());

    expect(tabs[INGESTA_TAB].rows).toHaveLength(1);
    expect(tabs["LEADS_BACKUP"]).toBeUndefined();
  });
});

describe("BL · QUÉ PIDE sale del slug cuando el formulario no lo pregunta", () => {
  it("la landing de implantes deja el servicio puesto", () => {
    expect(barbaraLizaurQuePide({ slug: "impl" } as never)).toBe("Implantes");
  });

  it("Navidad es la promo, el servicio son implantes", () => {
    expect(barbaraLizaurQuePide({ slug: "navidad" } as never)).toBe("Implantes");
  });

  it("si el paciente lo respondió, manda su respuesta", () => {
    expect(barbaraLizaurQuePide({ slug: "preguntas", situacion: "Ortodoncia" } as never)).toBe("Ortodoncia");
  });
});
