/**
 * Trinidad Fonollá · Vuelta al Cole: el cuestionario se guarda en `LEADS`.
 *
 * Antes el paso 2 resolvía en la página (calculaba el resultado, borraba la
 * cookie de continuidad y redirigía): las respuestas del paciente se perdían y
 * la pestaña de campaña `LEADS_OR_CP` era la única que las veía.
 *
 * Decisiones que fijan estas pruebas:
 * - La ÚNICA pestaña de leads es `LEADS` (34 columnas, la misma cabecera que
 *   Bárbara Lizaur). Ni `LEADS_OR_CP` ni `LEADS_IMPLANTES` reciben una llamada.
 * - La fila se alinea por NOMBRE contra la fila 1 viva: un nombre que falta se
 *   avisa por log y el resto se escribe, porque perder el paciente es peor.
 * - La fila destino es la de debajo de la última con NOMBRE: la fórmula del
 *   enlace de WhatsApp llega hasta el final de la hoja.
 * - El paso 1 devuelve `lead_id`; el paso 2 completa ESA fila y el redirect lo
 *   decide el servidor. Sin cookie: sin `lead_id` no hay continuación.
 * - El cuestionario se guarda en `DETALLE` como «etiqueta: valor», una línea
 *   por respuesta y sin duplicados.
 * - El formulario de la landing manda `consent` desde una casilla real y deja
 *   el email opcional (RGPD): nada de `consent: true` incrustado.
 *
 * El fetch está simulado: ninguna prueba toca una hoja real. */
const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf8");
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  leadRowToAppendValues,
  resetTrinidadFonollaFetch,
  setTrinidadFonollaFetch,
  SHEET_TAB_TRINIDAD_FONOLLA,
  TRINIDAD_FONOLLA_LEADS_HEADER,
  trinidadFonollaAdapter,
} from "../functions/api/adapters/trinidad-fonolla";
import { validateLead } from "../functions/api/_lib/validate";
import type { FetchLike } from "../functions/api/adapters/sheets";
import type { Env, LeadRow } from "../functions/api/adapters/base";
import { handleLeadRequest } from "../functions/api/lead";
import {
  decodeTrinidadAnswers,
  encodeTrinidadAnswers,
  TRINIDAD_QUESTIONS_LEAD_ID_PARAM,
  TRINIDAD_QUESTIONS_PATH,
  trinidadAnswersDetalle,
  trinidadAnswersOutcome,
  type TrinidadAnswers,
} from "../src/lib/trinidad-questionnaire";

const SHEET_ID = "1gT3nlqZLoDv6EAYUodox14E0g5_2K_yjNIStCtXfc5Y";
/** La ÚNICA pestaña de leads: la que ya montó el dueño con la cabecera de BL. */
const INGESTA_TAB = "LEADS";
/** Pestaña vieja de la campaña: queda congelada, la app no le escribe. */
const OLD_CAMPAIGN_TAB = "LEADS_OR_CP";
/** Pestaña que el código pretendía usar y que no existe en la hoja. */
const MISSING_TAB = "LEADS_IMPLANTES";

/** Instante fijo de entrada: 10:20 UTC = 11:20 en Madrid (noviembre, CET). */
const FECHA = "2026-11-06T10:20:30.400Z";
const FECHA_LEGIBLE = "06/11/2026 11:20";

/** Fila 1 VIVA de `LEADS` de Trinidad: las 34 columnas del estándar. */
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

/** Columnas de la CLÍNICA: la app no las escribe nunca. */
const CLINIC_COLUMNS = [
  "MOTIVO DE CONSULTA",
  "INTENTO DE CONTACTO #1", "INTENTO DE CONTACTO #2", "INTENTO DE CONTACTO #3",
  "INTENTO DE CONTACTO #4", "FECHA CITA", "¿AGENDADO?", "RECORDATORIO DE ASISTENCIA 24H",
  "RECORDATORIO DE ASISTENCIA 3H", "¿ACUDIÓ?", "¿COMPRÓ?", "¿COMPRÓ MÁS?", "OBSERVACIONES",
  "PRESUPUESTO (€)", "ACEPTADO (€)", "FACTURACIÓN (€)", "ESTADO",
  "OBSERVACIONES POST PRESUPUESTO", "ACTUALIZACIÓN SEMANAL",
];

/** Fila del ancho de la cabecera con los valores dados por NOMBRE de columna. */
function rowOf(values: Record<string, string>): string[] {
  const row = LEADS_HEADER.map(() => "");
  for (const [name, value] of Object.entries(values)) row[colIndex(name)] = value;
  return row;
}

const LEAD = {
  clinic: "trinidad-fonolla",
  slug: "vuelta-cole",
  nombre: "Persona de prueba",
  hijo: "Lucía, 13 años",
  telefono: "600123456",
  email: "prueba@example.com",
  consent: true,
};

const LEAD_ROW: LeadRow = {
  nombre: LEAD.nombre,
  telefono: LEAD.telefono,
  email: LEAD.email,
  hijo: LEAD.hijo,
  consent: true,
  clinic: LEAD.clinic,
  slug: LEAD.slug,
  utms: { utm_source: "meta", utm_campaign: "campana-x" },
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

  /**
   * Google resuelve el nombre de pestaña de un rango SIN distinguir mayúsculas:
   * el fake hace lo mismo para no bendecir un nombre mal escrito en el código.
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

    // `spreadsheets.batchUpdate` (addSheet).
    if (method === "POST" && decoded.endsWith(":batchUpdate")) {
      const body = JSON.parse(String(init?.body)) as {
        requests: Array<{ addSheet?: { properties?: { title?: string } } }>;
      };
      calls.push({ kind: "add-sheet", url: decoded, body });
      for (const request of body.requests) {
        const title = request.addSheet?.properties?.title;
        if (typeof title !== "string") continue;
        tabs[title] = { header: [], rows: [] };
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

  setTrinidadFonollaFetch(fetchFn);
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

/** Hoja como está hoy en vivo: `LEADS` montada por el dueño y la vieja pestaña. */
function liveTabs(): Record<string, FakeTab> {
  return {
    [INGESTA_TAB]: { header: [...LEADS_HEADER], rows: [] },
    [OLD_CAMPAIGN_TAB]: { header: ["FECHA ENTRADA", "NOMBRE", "MÓVIL", "EMAIL"], rows: [] },
  };
}

async function sheetEnv(extra: Env = {}): Promise<Env> {
  return { SHEET_ID_TRINIDAD_FONOLLA: SHEET_ID, GOOGLE_SA_JSON: await makeSaJson(), ...extra };
}

afterEach(() => {
  resetTrinidadFonollaFetch();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/* -------------------------------------------------------------------------- *
 * T1 · una sola pestaña `LEADS`, 34 columnas, alineada por NOMBRE.
 * ------------------------------------------------------------------------ */

describe("Trinidad Fonollá · la hoja de destino es `LEADS`", () => {
  it("declara la cabecera de 34 columnas de Bárbara Lizaur y la pestaña única", () => {
    expect([...TRINIDAD_FONOLLA_LEADS_HEADER]).toEqual(LEADS_HEADER);
    expect(SHEET_TAB_TRINIDAD_FONOLLA).toBe(INGESTA_TAB);
  });

  it("escribe la fila en `LEADS` y ni una llamada a LEADS_OR_CP ni a LEADS_IMPLANTES", async () => {
    const tabs = liveTabs();
    const fake = fakeSheets(tabs);
    vi.useFakeTimers({ now: new Date(FECHA) });

    await trinidadFonollaAdapter.persistLead(LEAD_ROW, await sheetEnv());

    expect(fake.calls.every((call) => call.tab !== OLD_CAMPAIGN_TAB)).toBe(true);
    expect(fake.calls.every((call) => call.tab !== MISSING_TAB)).toBe(true);
    expect(tabs[OLD_CAMPAIGN_TAB].rows).toHaveLength(0);
    expect(tabs[MISSING_TAB]).toBeUndefined();
    expect(tabs[INGESTA_TAB].rows).toHaveLength(1);
    // La fila 1 viva queda BYTE A BYTE igual: no se reescribe.
    expect(tabs[INGESTA_TAB].header).toEqual(LEADS_HEADER);
    expect(fake.calls.some((call) => call.kind === "values-put" && /^A1:/.test(call.range ?? ""))).toBe(false);
  });

  it("cada valor cae bajo el NOMBRE de su columna y el bloque de la clínica queda vacío", async () => {
    const tabs = liveTabs();
    fakeSheets(tabs);
    vi.useFakeTimers({ now: new Date(FECHA) });

    await trinidadFonollaAdapter.persistLead(LEAD_ROW, await sheetEnv());

    const nueva = tabs[INGESTA_TAB].rows[0];
    expect(nueva).toHaveLength(LEADS_HEADER.length);
    expect(nueva[colIndex("FECHA")]).toBe(FECHA_LEGIBLE);
    expect(nueva[colIndex("NOMBRE")]).toBe(LEAD.nombre);
    expect(nueva[colIndex("TELEFONO")]).toBe(LEAD.telefono);
    expect(nueva[colIndex("EMAIL")]).toBe(LEAD.email);
    expect(nueva[colIndex("ORIGEN")]).toBe("Ortodoncia");
    expect(nueva[colIndex("DETALLE")]).toBe("Nombre y edad del peque: Lucía, 13 años");
    expect(nueva[colIndex("ID")]).toMatch(/^tf-[0-9a-f]{16}$/);
    expect(nueva[colIndex("SLUG")]).toBe("vuelta-cole");
    expect(nueva[colIndex("UTM_SOURCE")]).toBe("meta");
    expect(nueva[colIndex("UTM_CAMPAIGN")]).toBe("campana-x");
    for (const nombre of CLINIC_COLUMNS) expect(nueva[colIndex(nombre)]).toBe("");
    // `ENLACE WHATSAPP` es una fórmula de la hoja: la app no la escribe ni la pisa.
    expect(nueva[colIndex("ENLACE WHATSAPP")]).toBe("");
  });

  it("la fila destino es la de debajo de la última con NOMBRE, no la última con algo", async () => {
    const previa = rowOf({ NOMBRE: "Lead previo", TELEFONO: "+34600000000", ID: "tf-0000000000000000" });
    // Fila con SOLO la fórmula del enlace: así replica la hoja hasta el final.
    const soloFormula = rowOf({
      "ENLACE WHATSAPP": '=HYPERLINK("https://wa.me/34600000000";"ENLACE WHATSAPP")',
    });
    const tabs = liveTabs();
    tabs[INGESTA_TAB].rows.push(previa, soloFormula);
    fakeSheets(tabs);
    vi.useFakeTimers({ now: new Date(FECHA) });

    await trinidadFonollaAdapter.persistLead(LEAD_ROW, await sheetEnv());

    // Fila 3 = justo debajo del último NOMBRE (fila 2), sin saltar a la 4.
    expect(tabs[INGESTA_TAB].rows).toHaveLength(2);
    expect(tabs[INGESTA_TAB].rows[0]).toEqual(previa);
    expect(tabs[INGESTA_TAB].rows[1][colIndex("NOMBRE")]).toBe(LEAD.nombre);
    // La fórmula del enlace de WhatsApp de esa fila sigue en su celda.
    expect(tabs[INGESTA_TAB].rows[1][colIndex("ENLACE WHATSAPP")]).toBe(soloFormula[colIndex("ENLACE WHATSAPP")]);
  });

  it("escribe sólo tramos contiguos de columnas propias: ni la fila entera ni la clínica", async () => {
    const tabs = liveTabs();
    const fake = fakeSheets(tabs);
    vi.useFakeTimers({ now: new Date(FECHA) });

    await trinidadFonollaAdapter.persistLead(LEAD_ROW, await sheetEnv());

    const escrituras = fake.calls.filter((call) => call.kind === "values-put");
    expect(escrituras.every((call) => call.tab === INGESTA_TAB)).toBe(true);
    expect(escrituras.every((call) => call.valueInputOption === "RAW")).toBe(true);
    const ranges = escrituras.map((call) => String(call.range));
    // FECHA (A), identidad (C:G), bloque técnico (AB:AH) y, al final, DETALLE (H):
    // la celda del DETALLE sale de `escribirDetalle`, igual que en el paso 2.
    expect(ranges).toEqual(["A2:A2", "C2:G2", "AB2:AH2", "H2:H2"]);
    // `ENLACE WHATSAPP` es la columna M: nunca aparece en un rango.
    for (const range of ranges) expect(range).not.toMatch(/M/);
  });

  it("una cabecera sin TELEFONO no pierde el paciente: escribe el resto y avisa", async () => {
    const header = LEADS_HEADER.filter((name) => name !== "TELEFONO");
    const tabs = { ...liveTabs(), [INGESTA_TAB]: { header, rows: [] } };
    fakeSheets(tabs);
    vi.useFakeTimers({ now: new Date(FECHA) });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await trinidadFonollaAdapter.persistLead(LEAD_ROW, await sheetEnv());

    expect(tabs[INGESTA_TAB].rows).toHaveLength(1);
    const fila = tabs[INGESTA_TAB].rows[0];
    expect(fila[header.indexOf("NOMBRE")]).toBe(LEAD.nombre);
    expect(fila[header.indexOf("EMAIL")]).toBe(LEAD.email);
    // El móvil no se cuela en la celda de al lado.
    expect(fila).not.toContain(LEAD.telefono);
    expect(warn).toHaveBeenCalled();
  });

  it("SHEETS_MOCK=1 sigue siendo un stub sin peticiones a Google", async () => {
    const tabs = liveTabs();
    const fake = fakeSheets(tabs);

    const result = await trinidadFonollaAdapter.persistLead(LEAD_ROW, { SHEETS_MOCK: "1" });

    expect(fake.calls).toHaveLength(0);
    expect(tabs[INGESTA_TAB].rows).toHaveLength(0);
    expect(result).toMatchObject({ id: expect.stringMatching(/^tf-[0-9a-f]{16}$/) });
  });
});

/* -------------------------------------------------------------------------- *
 * T2 + T3 · el paso 2 completa la MISMA fila y el servidor decide el redirect.
 * ------------------------------------------------------------------------ */

const ANSWERS_PRINCIPAL: TrinidadAnswers = {
  teeth: "si",
  breathing: "si",
  habits: ["unas", "dedo"],
  signals: ["torcidos", "respiracion"],
};

async function runStep1(env: Env, tabs: Record<string, FakeTab>) {
  fakeSheets(tabs);
  vi.useFakeTimers({ now: new Date(FECHA) });
  const first = await handleLeadRequest(LEAD, env, trinidadFonollaAdapter);
  return first;
}

describe("Trinidad Fonollá · paso 1 entrega el id de la fila", () => {
  it("responde lead_id y el redirect al cuestionario con ese id", async () => {
    const tabs = liveTabs();
    const env = await sheetEnv();

    const first = await runStep1(env, tabs);

    expect(first.status).toBe(200);
    expect(first.json.ok).toBe(true);
    expect(String(first.json.lead_id)).toMatch(/^tf-[0-9a-f]{16}$/);
    expect(first.json.redirect).toBe(
      `${TRINIDAD_QUESTIONS_PATH}?${TRINIDAD_QUESTIONS_LEAD_ID_PARAM}=${encodeURIComponent(String(first.json.lead_id))}`,
    );
    // El id del JSON es el que quedó escrito en la columna ID de esa fila.
    expect(tabs[INGESTA_TAB].rows[0][colIndex("ID")]).toBe(first.json.lead_id);
  });

  it("el email es opcional: sin email el alta sigue siendo válida", async () => {
    const persistLead = vi.fn(async (_row: LeadRow) => ({ id: "tf-0000000000000001" }));
    const result = await handleLeadRequest({ ...LEAD, email: "" }, { SHEETS_MOCK: "1" }, { persistLead });
    expect(result.status).toBe(200);
    expect(result.json.ok).toBe(true);
    expect(persistLead).toHaveBeenCalledOnce();
  });

  it("el peque sigue siendo obligatorio en el paso 1", async () => {
    const persistLead = vi.fn(async (_row: LeadRow) => ({ id: "tf-0000000000000001" }));
    const result = await handleLeadRequest({ ...LEAD, hijo: "" }, { SHEETS_MOCK: "1" }, { persistLead });
    expect(result).toEqual({ status: 400, json: { ok: false, error: "invalid_hijo" } });
    expect(persistLead).not.toHaveBeenCalled();
  });
});

describe("Trinidad Fonollá · paso 2 persiste el cuestionario", () => {
  it("completa la MISMA fila con las respuestas etiquetadas y redirige al gracias de conversión", async () => {
    const tabs = liveTabs();
    const env = await sheetEnv();
    const first = await runStep1(env, tabs);
    const leadId = String(first.json.lead_id);

    const second = await handleLeadRequest(
      {
        clinic: "trinidad-fonolla",
        slug: "vuelta-cole",
        step: 2,
        lead_id: leadId,
        situacion: encodeTrinidadAnswers(ANSWERS_PRINCIPAL),
      },
      env,
      trinidadFonollaAdapter,
    );

    expect(second).toEqual({ status: 200, json: { ok: true, redirect: "/gracias?lead_ok=1", lead_id: leadId } });
    // Ni una fila nueva: el cuestionario es de la fila del paso 1.
    expect(tabs[INGESTA_TAB].rows).toHaveLength(1);
    const row = tabs[INGESTA_TAB].rows[0];
    expect(row[colIndex("ID")]).toBe(leadId);
    expect(row[colIndex("DETALLE")]).toBe(
      "Nombre y edad del peque: Lucía, 13 años · Dientes movidos: Sí · Respiración: Sí · Hábitos: Se muerde las uñas, Se chupa el dedo · Señales: Los dientes definitivos salen torcidos, Respira por la boca",
    );
    // El resto de la fila no se toca: la clínica sigue viendo lo mismo.
    expect(row[colIndex("NOMBRE")]).toBe(LEAD.nombre);
    expect(row[colIndex("TELEFONO")]).toBe(LEAD.telefono);
  });

  it.each([
    ["alternativa", { teeth: "no", breathing: "no", habits: ["unas"], signals: ["torcidos"] }, "/gracias-cordoba/"],
    ["omitido", { teeth: "", breathing: "", habits: [], signals: [] }, "/gracias-cordoba/"],
  ])("con respuestas %s el redirect lo decide el servidor", async (_outcome, answers, redirect) => {
    const tabs = liveTabs();
    const env = await sheetEnv();
    const first = await runStep1(env, tabs);

    const leadId = String(first.json.lead_id);

    const second = await handleLeadRequest(
      {
        clinic: "trinidad-fonolla",
        slug: "vuelta-cole",
        step: 2,
        lead_id: leadId,
        situacion: encodeTrinidadAnswers(answers as TrinidadAnswers),
      },
      env,
      trinidadFonollaAdapter,
    );

    expect(second).toEqual({ status: 200, json: { ok: true, redirect, lead_id: leadId } });
    expect(tabs[INGESTA_TAB].rows).toHaveLength(1);
  });

  it("reenviar el paso 2 no duplica líneas en DETALLE", async () => {
    const tabs = liveTabs();
    const env = await sheetEnv();
    const first = await runStep1(env, tabs);
    const body = {
      clinic: "trinidad-fonolla",
      slug: "vuelta-cole",
      step: 2 as const,
      lead_id: String(first.json.lead_id),
      situacion: encodeTrinidadAnswers(ANSWERS_PRINCIPAL),
    };

    await handleLeadRequest(body, env, trinidadFonollaAdapter);
    const afterOne = tabs[INGESTA_TAB].rows[0][colIndex("DETALLE")];
    await handleLeadRequest(body, env, trinidadFonollaAdapter);

    expect(tabs[INGESTA_TAB].rows).toHaveLength(1);
    expect(tabs[INGESTA_TAB].rows[0][colIndex("DETALLE")]).toBe(afterOne);
  });

  it("sin lead_id el paso 2 se rechaza: no se pierde en silencio", async () => {
    const tabs = liveTabs();
    const env = await sheetEnv();
    fakeSheets(tabs);

    const result = await handleLeadRequest(
      {
        clinic: "trinidad-fonolla",
        slug: "vuelta-cole",
        step: 2,
        situacion: encodeTrinidadAnswers(ANSWERS_PRINCIPAL),
      },
      env,
      trinidadFonollaAdapter,
    );

    expect(result).toEqual({ status: 400, json: { ok: false, error: "missing_lead_id" } });
    expect(tabs[INGESTA_TAB].rows).toHaveLength(0);
  });

  it("un lead_id desconocido responde 404 y no inventa una fila", async () => {
    const tabs = liveTabs();
    const env = await sheetEnv();
    fakeSheets(tabs);

    const result = await handleLeadRequest(
      {
        clinic: "trinidad-fonolla",
        slug: "vuelta-cole",
        step: 2,
        lead_id: "tf-00000000000000ff",
        situacion: encodeTrinidadAnswers(ANSWERS_PRINCIPAL),
      },
      env,
      trinidadFonollaAdapter,
    );

    expect(result).toEqual({ status: 404, json: { ok: false, error: "lead_not_found" } });
    expect(tabs[INGESTA_TAB].rows).toHaveLength(0);
  });

  it("rechaza respuestas fuera del catálogo cerrado (nada de texto libre)", async () => {
    const tabs = liveTabs();
    const env = await sheetEnv();
    fakeSheets(tabs);

    const result = await handleLeadRequest(
      {
        clinic: "trinidad-fonolla",
        slug: "vuelta-cole",
        step: 2,
        lead_id: "tf-00000000000000ff",
        situacion: "dientes=le-duelen-mucho",
      },
      env,
      trinidadFonollaAdapter,
    );

    expect(result).toEqual({ status: 400, json: { ok: false, error: "invalid_situacion" } });
    expect(tabs[INGESTA_TAB].rows).toHaveLength(0);
  });
});

/* -------------------------------------------------------------------------- *
 * El cuestionario: catálogo cerrado, resultado y formato de `DETALLE`.
 * ------------------------------------------------------------------------ */

describe("cuestionario de Trinidad Fonollá", () => {
  it.each([
    ["si", "unas", "torcidos", "principal"],
    ["si", "dedo", "otra", "principal"],
    ["no", "unas", "torcidos", "alternativa"],
    ["duda", "unas", "otra", "alternativa"],
    ["si", "ninguno", "torcidos", "alternativa"],
    ["si", "bolis", "nada", "alternativa"],
    ["si", "unas", "", "alternativa"],
    ["si", "", "torcidos", "alternativa"],
    ["", "unas", "torcidos", "alternativa"],
  ])("con dientes %s, hábito %s y señal %s elige %s", (teeth, habit, signal, outcome) => {
    const answers: TrinidadAnswers = {
      teeth,
      breathing: "duda",
      habits: habit ? [habit] : [],
      signals: signal ? [signal] : [],
    };
    const roundTrip = decodeTrinidadAnswers(encodeTrinidadAnswers(answers));
    expect(roundTrip).toBeDefined();
    expect(trinidadAnswersOutcome(roundTrip!)).toBe(outcome);
  });

  it("distingue el cuestionario vacío de una respuesta explícita de «No»", () => {
    const empty = decodeTrinidadAnswers(encodeTrinidadAnswers({ teeth: "", breathing: "", habits: [], signals: [] }));
    expect(trinidadAnswersOutcome(empty!)).toBe("omitido");
    const explicitNo = decodeTrinidadAnswers(
      encodeTrinidadAnswers({ teeth: "no", breathing: "", habits: [], signals: [] }),
    );
    expect(trinidadAnswersOutcome(explicitNo!)).toBe("alternativa");
  });

  it("da prioridad a «No he notado nada» aunque venga otra señal", () => {
    const answers = decodeTrinidadAnswers(
      encodeTrinidadAnswers({ teeth: "si", breathing: "no", habits: ["dedo"], signals: ["torcidos", "nada"] }),
    );
    expect(trinidadAnswersOutcome(answers!)).toBe("alternativa");
  });

  it("rechaza valores fuera del catálogo cerrado", () => {
    expect(decodeTrinidadAnswers("dientes=desconocido")).toBeUndefined();
    expect(decodeTrinidadAnswers("dientes=si; respiracion=le-duelen")).toBeUndefined();
    expect(decodeTrinidadAnswers("dientes=si; habitos=desconocido")).toBeUndefined();
    expect(decodeTrinidadAnswers("texto libre sin clave=valor")).toBeUndefined();
  });

  it("acepta las señales nuevas y conserva el significado de formularios antiguos", () => {
    const answers = decodeTrinidadAnswers("senales=colmillos-montados,dientes-amontonados,torcidos");
    expect(answers).toBeDefined();
    expect(trinidadAnswersDetalle(answers!)).toEqual([
      "Señales: Colmillos montados, Dientes amontonados, Los dientes definitivos salen torcidos",
    ]);
  });
});

describe("Trinidad Fonollá · PRESERVE", () => {
  it("mantiene el vocabulario de identidad y el peque en su celda", () => {
    // La fila de identidad sigue siendo la misma: fecha, motivo, nombre, móvil, email.
    const values = leadRowToAppendValues(LEAD_ROW, FECHA);
    expect(values).toHaveLength(5);
    expect(values[0]).toBe(FECHA_LEGIBLE);
    expect(values[1]).toBe(LEAD.hijo);
    expect(values[2]).toBe(LEAD.nombre);
    expect(values[3]).toBe(LEAD.telefono);
    expect(values[4]).toBe(LEAD.email);
  });

  it("el id es determinista: reintentar el alta no duplica la fila", async () => {
    const tabs = liveTabs();
    const env = await sheetEnv();
    fakeSheets(tabs);
    vi.useFakeTimers({ now: new Date(FECHA) });

    await trinidadFonollaAdapter.persistLead(LEAD_ROW, env);
    await trinidadFonollaAdapter.persistLead(LEAD_ROW, env);

    expect(tabs[INGESTA_TAB].rows).toHaveLength(1);
  });

  it("sin slug la petición sigue siendo válida (la landing de implantes no lo manda)", async () => {
    const persistLead = vi.fn(async (_row: LeadRow) => ({ id: "tf-0000000000000001" }));
    const result = await handleLeadRequest(
      { clinic: "trinidad-fonolla", nombre: "Ana", telefono: "600123456", horario: "manana", consent: true },
      { SHEETS_MOCK: "1" },
      { persistLead },
    );
    expect(result.status).toBe(200);
    expect(result.json.redirect).toBe("/gracias?lead_ok=1");
  });
});

/* -------------------------------------------------------------------------- *
 * T4 + T5 · el formulario de la landing: email opcional, consentimiento real y
 * aviso con el copy de ortodoncia de la clínica.
 * ------------------------------------------------------------------------ */

describe("formulario de la landing de Trinidad Fonollá", () => {
  const formSource = read("src/clinics/trinidad-fonolla/VueltaColeForm.astro");
  // El frontmatter son los descriptores; el aviso vive en el marcado.
  const markup = formSource.replace(/^---[\s\S]*?\n---/, "");

  it("el email es opcional y nombre, peque y teléfono siguen obligatorios", () => {
    // El único campo que apaga `required` es el email.
    expect(formSource.match(/required: false/g)).toHaveLength(1);
    expect(formSource).toMatch(/name: "email"[\s\S]{0,300}required: false/);
    // Los otros tres descriptores siguen pidiendo el dato.
    for (const field of ["nombre", "hijo", "telefono"]) {
      expect(formSource).toMatch(new RegExp(`name: "${field}"[\\s\\S]{0,300}required: true`));
    }
  });

  it("el consentimiento es «al enviar aceptas», sin casilla", () => {
    // Regla del repo (docs/formularios.md): el acto de enviar ES la aceptación.
    expect(formSource).not.toContain('name="consent"');
    expect(formSource).not.toContain('type="checkbox"');
    expect(formSource).toContain("Al enviar aceptas");
    expect(formSource).toContain('href="/privacidad"');
  });

  it("el aviso de privacidad habla de ortodoncia y no de implantes", () => {
    expect(markup.toLowerCase()).not.toContain("implante");
    expect(markup.toLowerCase()).toContain("ortodoncia");
    expect(markup).toContain("/privacidad");
  });
});

describe("Trinidad · slug sonrisa", () => {
  it("acepta el alta sin horario: el formulario no pregunta horario", () => {
    // Regresión: validar solo contra el slug histórico "vuelta-cole" hacía que
    // sonrisa cayera en la rama genérica, que exige `horario`, y toda alta
    // terminaba en "Elige en qué horario prefieres que te llamemos".
    for (const slug of ["sonrisa", "vuelta-cole"]) {
      const r = validateLead({ clinic: "trinidad-fonolla", slug, nombre: "Ana", telefono: "+34600111222", consent: true, hijo: "Lucia 9" });
      expect(r.ok).toBe(true);
    }
  });

  it("sigue rechazando un horario inventado cuando viene", () => {
    const r = validateLead({
      clinic: "trinidad-fonolla",
      slug: "sonrisa",
      nombre: "Ana",
      telefono: "+34600111222",
      consent: true,
      hijo: "Lucia 9",
      horario: "a la hora de la siesta",
    });
    expect(r.ok).toBe(false);
  });
});
