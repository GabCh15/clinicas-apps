/**
 * Bárbara Lizaur: escritura de leads en la hoja REAL y pestaña consolidada
 * `LEADS`.
 *
 * Medido en vivo (hoja `1tRX9rQcv_PAuEDti8ulGhbRnqq0JSPW1qVld-7KXqF0`) antes de
 * este cambio: el adaptador declaraba `FECHA | … | CAMPAÑA` mientras la fila 1
 * viva de `LEADS_IMPLANTES` dice `FECHA ENTRADA | HORARIO… | NOMBRE | MÓVIL |
 * EMAIL | CONTACTO WHATSAPP | INTENTO CONTACTO #1 | INTENTO CONTACTO #2`.
 * `ensureHeaderAndAppend` AMPLIABA la fila 1 del dueño con dos columnas
 * inventadas y la fecha caía en la columna nueva: `FECHA ENTRADA` quedaba vacía.
 *
 * Decisiones que fijan estas pruebas (ver la cabecera de `leadRowToAppendValues`):
 * - La pestaña de campaña escribe SÓLO las cinco columnas del dueño que existen.
 * - La fecha de la campaña es legible (`dd/mm/aaaa hh:mm`, hora de Madrid); la
 *   consolidada guarda el ISO crudo.
 * - La consolidada `LEADS` se crea por código si falta y cada lead deja UNA fila
 *   con el ID del lead (mismo ID con el que se cruzan las dos pestañas: la
 *   pestaña del dueño no tiene columna `ID` y no se le añade).
 * - La escritura de `LEADS` es best-effort: si falla, se registra
 *   `barbara_lizaur_leads_ingesta_error` y el lead queda en `LEADS_IMPLANTES`.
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
const CAMPAIGN_TAB = "LEADS_IMPLANTES";
const INGESTA_TAB = "LEADS";
const VUELTA_COLE_TAB = "Vuelta_Cole";

/** Instante fijo de entrada: 10:20 UTC = 11:20 en Madrid (noviembre, CET). */
const FECHA = "2026-11-06T10:20:30.400Z";
const FECHA_LEGIBLE = "06/11/2026 11:20";

/**
 * Id de campaña verificado en este repositorio: `campaigns/planes/goi-alineadores.yaml`
 * ("la campaña 120250361176390097") y su nombre leído de la API viva en
 * `tests/campana-dry-run.test.ts`. `CAMPAÑA` resuelve el nombre a partir del id,
 * así que el mismo id vale en cualquier clínica.
 */
const KNOWN_CAMPAIGN_ID = "120250361176390097";
const KNOWN_CAMPAIGN_LABEL = "GOI | ALINEADORES | ABO 15 | Landing | NOV2026";

/** Fila 1 VIVA de `LEADS_IMPLANTES` (8 columnas: 5 de la app + 3 del dueño). */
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

/** Cabecera consolidada canónica (ID primero, 12 columnas: `CAMPAÑA` última). */
const INGESTA_HEADER = [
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
  "CAMPAÑA",
];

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
   * (la aserción de que la pestaña viva es `LEADS_IMPLANTES` va aparte).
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

    // `spreadsheets.batchUpdate` (addSheet): la consolidada nace por código.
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

function ingestaTab(rows: string[][] = []): FakeTab {
  return { header: [...INGESTA_HEADER], rows };
}

/** Hoja como está hoy en vivo: las pestañas reales del dueño. */
function liveTabs(): Record<string, FakeTab> {
  return {
    [CAMPAIGN_TAB]: campaignTab(),
    [VUELTA_COLE_TAB]: { header: ["FECHA ENTRADA", "NOMBRE", "MÓVIL", "CURSO"], rows: [] },
  };
}

async function run(lead: LeadRow, tabs: Record<string, FakeTab>, envExtra: Env = {}) {
  vi.useFakeTimers({ now: new Date(FECHA) });
  const env: Env = { SHEET_ID_BARBARA_LIZAUR: SHEET_ID, GOOGLE_SA_JSON: await makeSaJson(), ...envExtra };
  const fake = fakeSheets(tabs);
  await barbaraLizaurAdapter.persistLead(lead, env);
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
  const initialRows = tabs[CAMPAIGN_TAB].rows.length;

  const first = await handleLeadRequest(contact, env, barbaraLizaurAdapter);
  expect(first).toMatchObject({ status: 200, json: { ok: true, redirect: "/navidad-preguntas", lead_id: expect.any(String) } });
  const leadId = String(first.json.lead_id);
  expect(tabs[CAMPAIGN_TAB].rows).toHaveLength(initialRows + 1);
  expect(tabs[CAMPAIGN_TAB].rows.at(-1)?.[1]).toContain("Pendiente de responder");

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
    expect(tabs[CAMPAIGN_TAB].rows).toHaveLength(initialRows + 1);
    expect(tabs[CAMPAIGN_TAB].rows.at(-1)?.[1]).toContain(`Cuota: ${cuota}`);
  }
});

describe("Bárbara Lizaur · la cola de campaña se alinea con la hoja viva", () => {
  it("la cabecera declarada es exactamente la viva: sin nombres sobrantes ni faltantes", () => {
    expect([...BARBARA_LIZAUR_SHEET_HEADER]).toEqual([
      "FECHA ENTRADA",
      "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
      "NOMBRE",
      "MÓVIL",
      "EMAIL",
    ]);
    // La fila que se escribe tiene el ancho declarado: nada de columnas de más.
    expect(leadRowToAppendValues(LEAD, FECHA)).toHaveLength(BARBARA_LIZAUR_SHEET_HEADER.length);
    // Sin columna de campaña: la atribución vive en la consolidada (`UTM_CAMPAIGN`).
    expect([...BARBARA_LIZAUR_SHEET_HEADER]).not.toContain("CAMPAÑA");
    expect([...BARBARA_LIZAUR_SHEET_HEADER]).not.toContain("FECHA");
  });

  it("no toca la fila 1 del dueño y escribe la fecha legible bajo FECHA ENTRADA", async () => {
    const tabs = liveTabs();
    const { calls } = await run(LEAD, tabs);

    // La fila 1 viva queda BYTE A BYTE igual: no se le añaden columnas.
    expect(tabs[CAMPAIGN_TAB].header).toEqual(LIVE_CAMPAIGN_HEADER);
    // Y no hubo ninguna reescritura de cabecera (PUT a …!1:1).
    expect(
      calls.some(
        (call) => call.kind === "values-put" && call.tab === CAMPAIGN_TAB && call.range === "1:1",
      ),
    ).toBe(false);

    const nueva = tabs[CAMPAIGN_TAB].rows[0];
    // Fecha legible en la columna que existe (`FECHA ENTRADA`), no ISO y no vacía.
    expect(nueva[0]).toBe(FECHA_LEGIBLE);
    // El resto de la identidad, bajo su nombre.
    expect(nueva[1]).toBe("");
    expect(nueva[2]).toBe(LEAD.nombre);
    expect(nueva[3]).toBe(LEAD.telefono);
    expect(nueva[4]).toBe(LEAD.email);
    // La campaña NO se escribe en la pestaña del dueño.
    expect(nueva).not.toContain("campana-x");
  });
});

describe("Bárbara Lizaur · pestaña consolidada LEADS", () => {
  it("crea `LEADS` con la cabecera consolidada y escribe la fila del lead", async () => {
    const tabs = liveTabs();
    const { calls } = await run(LEAD, tabs);

    // Se crea por código: UNA petición addSheet con el nombre declarado.
    const creadas = calls.filter((call) => call.kind === "add-sheet");
    expect(creadas).toHaveLength(1);
    expect(JSON.stringify(creadas[0].body)).toContain(`"title":"${INGESTA_TAB}"`);

    // La pestaña nace con la cabecera canónica (12 columnas, la del dueño).
    expect(tabs[INGESTA_TAB].header).toEqual(INGESTA_HEADER);

    const fila = tabs[INGESTA_TAB].rows[0];
    expect(fila.slice(0, INGESTA_HEADER.length)).toHaveLength(INGESTA_HEADER.length);
    // Orden del dueño: el ID manda la fila, y la fecha ISO cruda va después.
    expect(fila[0]).toMatch(/^bl-[0-9a-f]{16}$/);
    expect(fila[1]).toBe(FECHA);
    expect(fila[2]).toBe(LEAD.nombre);
    expect(fila[3]).toBe(LEAD.telefono);
    expect(fila[4]).toBe(LEAD.email);
    expect(fila[5]).toBe("implantes");
    expect(fila[6]).toBe("meta");
    expect(fila[7]).toBe("");
    expect(fila[8]).toBe("campana-x");
    expect(fila[9]).toBe("");
    expect(fila[10]).toBe("");
    // `CAMPAÑA` (12.ª columna): el id de `campana-x` no está verificado en el
    // repo, así que la celda muestra el id crudo —visible, nunca vacía— y el
    // ancho sigue siendo el de la cabecera.
    expect(fila[11]).toBe("campana-x");
  });

  it("`CAMPAÑA` lleva el nombre legible cuando el id está verificado", async () => {
    const tabs = liveTabs();
    await run({ ...LEAD, utms: { ...LEAD.utms, utm_campaign: KNOWN_CAMPAIGN_ID } }, tabs);

    const fila = tabs[INGESTA_TAB].rows[0];
    expect(fila.slice(0, INGESTA_HEADER.length)).toHaveLength(INGESTA_HEADER.length);
    // El id crudo no se pierde: vive en `UTM_CAMPAIGN`, y el nombre en `CAMPAÑA`.
    expect(fila[8]).toBe(KNOWN_CAMPAIGN_ID);
    expect(fila[11]).toBe(KNOWN_CAMPAIGN_LABEL);
    // Ninguna otra celda de la fila cambia.
    expect(fila[2]).toBe(LEAD.nombre);
    expect(fila[5]).toBe("implantes");
    expect(fila[7]).toBe("");
    expect(fila[9]).toBe("");
    expect(fila[10]).toBe("");
  });

  it("escribe el móvil como TEXTO exacto (el `+` no se pierde)", async () => {
    const tabs = liveTabs();
    const { calls } = await run(LEAD, tabs);

    const escrituras = calls.filter(
      (call) => call.kind === "values-put" && call.tab === INGESTA_TAB,
    );
    expect(escrituras).toHaveLength(1);
    // RAW: la hoja guarda el string, no reinterpreta `+34…` como número/fórmula.
    expect(escrituras[0].valueInputOption).toBe("RAW");
    expect(tabs[INGESTA_TAB].rows[0][3]).toBe("+34667257944");
  });

  it("no recrea `LEADS` si ya existe: escribe la fila debajo de la última", async () => {
    const filaPrevia = [
      "2026-11-05T09:00:00.000Z",
      "Lead previo",
      "+34600000000",
      "",
      "bl-0000000000000000",
      "",
      "implantes",
      "meta",
      "",
      "",
      "",
      "",
    ];
    const tabs = { ...liveTabs(), [INGESTA_TAB]: ingestaTab([filaPrevia]) };
    const { calls } = await run(LEAD, tabs);

    expect(calls.filter((call) => call.kind === "add-sheet")).toHaveLength(0);
    expect(tabs[INGESTA_TAB].header).toEqual(INGESTA_HEADER);
    expect(tabs[INGESTA_TAB].rows).toHaveLength(2);
    // La fila previa del dueño de la consolidada sigue intacta.
    expect(tabs[INGESTA_TAB].rows[0]).toEqual(filaPrevia);
    expect(tabs[INGESTA_TAB].rows[1][2]).toBe(LEAD.nombre);
    expect(
      calls.find((call) => call.kind === "values-put" && call.tab === INGESTA_TAB)?.range,
    ).toBe("A3:L3");
  });

  it("una fila por lead y en las dos pestañas: el ID del lead es la clave que las cruza", async () => {
    const tabs = liveTabs();
    await run(LEAD, tabs);
    await run(OTHER_LEAD, tabs);

    expect(tabs[CAMPAIGN_TAB].rows).toHaveLength(2);
    expect(tabs[INGESTA_TAB].rows).toHaveLength(2);

    // El ID de cada lead es estable y distinto: reintentar el alta no duplica.
    const ids = tabs[INGESTA_TAB].rows.map((row) => row[4]);
    expect(new Set(ids).size).toBe(2);
    await run(LEAD, tabs);
    expect(tabs[INGESTA_TAB].rows).toHaveLength(2);
    expect(tabs[INGESTA_TAB].rows[0][4]).toBe(ids[0]);

    // El ID que llega en el lead se respeta tal cual (es EL id del lead).
    const conId = { ...liveTabs() };
    await run({ ...LEAD, lead_id: "L-42" }, conId);
    expect(conId[INGESTA_TAB].rows[0][0]).toBe("L-42");
  });

  it("un fallo de `LEADS` no rompe el lead: queda en la pestaña de campaña y se registra", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    // Consolidada viva que no declara el vocabulario del contrato.
    const tabs: Record<string, FakeTab> = {
      ...liveTabs(),
      [INGESTA_TAB]: { header: ["FECHA ENTRADA", "NOMBRE"], rows: [] },
    };

    await expect(run(LEAD, tabs)).resolves.toBeDefined();

    // El lead está en la pestaña de campaña…
    expect(tabs[CAMPAIGN_TAB].rows).toHaveLength(1);
    expect(tabs[CAMPAIGN_TAB].rows[0][0]).toBe(FECHA_LEGIBLE);
    // …la consolidada no se escribió…
    expect(tabs[INGESTA_TAB].rows).toHaveLength(0);
    // …y el fallo quedó registrado con su clave.
    expect(warn.mock.calls.some((args) => String(args[0]) === "barbara_lizaur_leads_ingesta_error")).toBe(
      true,
    );
  });
});

describe("Bárbara Lizaur · PRESERVE", () => {
  it("las columnas del dueño no se tocan: quedan vacías en la fila nueva y conservan sus datos", async () => {
    const filaDelDueno = ["04/11/2026 09:15", "", "Lead previo", "+34600111000", "", "=ENLACE", "Llamado", ""];
    const tabs = { ...liveTabs(), [CAMPAIGN_TAB]: campaignTab([filaDelDueno]) };
    await run(LEAD, tabs);

    expect(tabs[CAMPAIGN_TAB].header).toEqual(LIVE_CAMPAIGN_HEADER);
    expect(tabs[CAMPAIGN_TAB].rows[0]).toEqual(filaDelDueno);
    const nueva = tabs[CAMPAIGN_TAB].rows[1];
    expect(nueva.slice(5)).toEqual(["", "", ""]);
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
    expect(tabs[CAMPAIGN_TAB].rows).toHaveLength(0);
    expect(tabs[INGESTA_TAB]).toBeUndefined();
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
    ).toBe("Mensualidades · con nómina o aval · 150-400 €/mes");
  });

  it("pago único", () => {
    expect(resumenNavidad({ forma_pago: "pago-unico" } as never)).toBe("Pago único");
  });

  it("ahora no puede", () => {
    expect(resumenNavidad({ forma_pago: "ahora-no" } as never)).toBe("Ahora no puede");
  });

  it("sin respuesta no inventa", () => {
    expect(resumenNavidad({} as never)).toBe("Preguntas completadas");
  });
});
