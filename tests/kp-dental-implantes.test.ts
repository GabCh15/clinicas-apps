/**
 * Landing de implantes de KP Dental (`/impl`): ingesta en la hoja de la
 * clínica, formulario de paciente y aviso por email.
 *
 * Specs: S4/S5 (adaptador y escritura en la hoja), S2/S3 (ruta y formulario),
 * S6 (redirect al /gracias genérico) y S7 (aviso BREVO con código de asunto
 * propio). S8 es despliegue y no se ejerce aquí.
 *
 * La escritura en la pestaña de campaña sigue `docs/hojas-estandar.md`: nombres
 * contra la fila 1 viva, fecha real en hora de Madrid, franjas legibles,
 * teléfono como texto, fórmula del enlace por fila, desplegables como regla y
 * presupuesto de 3 peticiones (una lectura, una escritura de valores, una de
 * reglas).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  KP_CAMPAIGN_DROPDOWN_COLUMNS,
  KP_DENTAL_SHEET_ID_DEFAULT,
  KP_DENTAL_TAB,
  KP_NAME_COLUMN_NAME,
  KP_PHONE_COLUMN_NAMES,
  KP_SHEET_TAB_AVASTURIAS,
  KP_SHEET_TAB_MORATALAZ,
  formatKpCampaignDate,
  kpCampaignCells,
  kpDentalAdapter,
  kpIngestaHeader,
  kpIngestaTab,
  resetKpDentalFetch,
  resolveKpCampaign,
  resolveKpLeadId,
  setKpDentalFetch,
} from "../functions/api/adapters/kp-dental";
import { WHATSAPP_LINK_FORMULA } from "../functions/api/adapters/goi";
import type { FetchLike } from "../functions/api/adapters/sheets";
import { toColLetters } from "../functions/api/adapters/sheets";
import type { Env, LeadAdapter, LeadRow } from "../functions/api/adapters/base";
import { clinicSheet } from "../functions/api/_lib/sheetContract";
import { DEFAULT_NOTIFY_TO, resolveNotifyTo } from "../functions/api/_lib/notify";
import { clearRateLimit, handleLeadRequest, redirectFor } from "../functions/api/lead";
import { adapterFor } from "../src/pages/api/lead";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

const SHEET_ID = "1rx9kyOhd6Rv8gg_BVhO3S5zvN95HYpCjwMK6C3nOE4U";
/** gid de `LEADS_IMPLANTES` en la planilla de la clínica. */
const CAMPAIGN_GID = 815263753;
/** gids medidos de las pestañas de campaña de cada sede (misma hoja). */
const CAMPAIGN_GID_MORATALAZ = 1016204799;
const CAMPAIGN_GID_AVASTURIAS = 1674674262;
/** Instante fijo de entrada: 10:20 UTC = 11:20 en Madrid (CET). */
const FECHA = "2026-11-06T10:20:30.400Z";
const FECHA_MADRID = "06/11/2026 11:20";

/**
 * Id de campaña verificado en este repositorio: `campaigns/planes/goi-alineadores.yaml`
 * ("la campaña 120250361176390097") y su nombre leído de la API viva en
 * `tests/campana-dry-run.test.ts`. El nombre legible depende SÓLO del id, así que
 * el mismo id demuestra la resolución de `CAMPAÑA` en cualquier clínica.
 */
const KNOWN_CAMPAIGN_ID = "120250361176390097";
const KNOWN_CAMPAIGN_LABEL = "GOI | ALINEADORES | ABO 15 | Landing | NOV2026";

const lead: LeadRow = {
  nombre: "Ana Pérez",
  telefono: "+34600111222",
  email: "ana@example.com",
  horario: "tarde",
  slug: "impl",
  consent: true,
  clinic: "kp-dental",
  utms: { utm_source: "meta", utm_medium: "cpc", utm_campaign: "implantes-madrid" },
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

const okAdapter: LeadAdapter = {
  async persistLead() {
    return undefined;
  },
};

/* -------------------------------------------------------------------------- *
 * Hoja en memoria: token, `spreadsheets.get` con grid data, `values:batchUpdate`,
 * `spreadsheets:batchUpdate`, `values:append` y `values` GET/PUT.
 * ------------------------------------------------------------------------ */

interface FakeTab {
  header: string[];
  /** Filas de datos desde la fila 2. */
  rows: string[][];
  /** Regla de desplegable de la fila de referencia (fila 2), por índice. */
  reference?: Array<Record<string, unknown> | undefined>;
}

interface SheetCall {
  kind: "token" | "grid" | "values-get" | "values-update" | "values-append" | "values-put" | "batch-update";
  tab?: string;
  range?: string;
  method: string;
  url: string;
  body?: unknown;
}

interface AppliedRule {
  sheetRow: number;
  columnIndex: number;
  rule: Record<string, unknown>;
}

function columnIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Fila del grid tal como la devuelve Google: sólo celdas con dato o regla. */
function gridRows(sheet: FakeTab): Array<{ values: Array<Record<string, unknown>> }> {
  const rows: Array<{ values: Array<Record<string, unknown>> }> = [
    {
      values: sheet.header.map((name) =>
        name ? { userEnteredValue: { stringValue: name } } : {},
      ),
    },
  ];
  const lastRow = Math.max(sheet.rows.length + 1, sheet.reference ? 2 : 1);
  for (let sheetRow = 2; sheetRow <= lastRow; sheetRow++) {
    const values = sheet.rows[sheetRow - 2] ?? [];
    const width = Math.max(sheet.header.length, values.length);
    const cells: Array<Record<string, unknown>> = [];
    for (let column = 0; column < width; column++) {
      const cell: Record<string, unknown> = {};
      const value = values[column];
      if (value !== undefined && value !== "") cell.userEnteredValue = { stringValue: value };
      const rule = sheetRow === 2 ? sheet.reference?.[column] : undefined;
      if (rule) cell.dataValidation = rule;
      cells.push(cell);
    }
    rows.push({ values: cells });
  }
  return rows;
}

function fakeSheets(tabs: Record<string, FakeTab>, opts: { failOnTab?: string } = {}) {
  const calls: SheetCall[] = [];
  const applied: AppliedRule[] = [];
  const tabByGid = new Map<number, string>([
    [CAMPAIGN_GID, KP_DENTAL_TAB],
    [CAMPAIGN_GID_MORATALAZ, KP_SHEET_TAB_MORATALAZ],
    [CAMPAIGN_GID_AVASTURIAS, KP_SHEET_TAB_AVASTURIAS],
  ]);
  const gidByTab = new Map<string, number>([...tabByGid].map(([gid, tab]) => [tab, gid]));

  const writeRow = (tab: FakeTab, sheetRow: number, startColumn: number, values: string[]) => {
    if (sheetRow === 1) {
      tab.header = values;
      return;
    }
    while (tab.rows.length < sheetRow - 1) tab.rows.push([]);
    const row = tab.rows[sheetRow - 2];
    const end = startColumn + values.length;
    while (row.length < end) row.push("");
    values.forEach((value, i) => {
      row[startColumn + i] = value;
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
      if (opts.failOnTab === tab) return new Response("upstream boom", { status: 500 });
      const sheet = tabs[tab];
      if (!sheet) return new Response("not found", { status: 404 });
      return Response.json({
        sheets: [
          {
            properties: { title: tab, sheetId: gidByTab.get(tab) ?? CAMPAIGN_GID },
            data: [{ rowData: gridRows(sheet) }],
          },
        ],
      });
    }

    if (decoded.includes("/values:batchUpdate")) {
      const body = JSON.parse(String(init?.body)) as {
        valueInputOption?: string;
        data: Array<{ range: string; values: string[][] }>;
      };
      calls.push({ kind: "values-update", method, url: decoded, body });
      for (const entry of body.data) {
        const match = /^'(.+)'!([A-Z]+)(\d+)(?::[A-Z]+\d+)?$/.exec(entry.range);
        if (!match) return new Response("bad range", { status: 400 });
        const sheet = tabs[match[1]];
        if (!sheet) return new Response("not found", { status: 404 });
        writeRow(sheet, Number(match[3]), columnIndex(match[2]), entry.values[0]);
      }
      return Response.json({ spreadsheetId: SHEET_ID, responses: [] });
    }

    if (decoded.endsWith(":batchUpdate")) {
      const body = JSON.parse(String(init?.body)) as {
        requests: Array<Record<string, any>>;
      };
      calls.push({ kind: "batch-update", method, url: decoded, body });
      for (const request of body.requests) {
        if (request.updateCells) {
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
        if (request.setDataValidation) {
          const range = request.setDataValidation.range as {
            startRowIndex: number;
            startColumnIndex: number;
          };
          applied.push({
            sheetRow: range.startRowIndex + 1,
            columnIndex: range.startColumnIndex,
            rule: request.setDataValidation.rule as Record<string, unknown>,
          });
        }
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
      calls.push({ kind: "values-append", tab, range, method, url: decoded, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (opts.failOnTab === tab) return new Response("upstream boom", { status: 500 });
      if (!sheet) return new Response("not found", { status: 404 });
      const row = (JSON.parse(String(init?.body)) as { values: string[][] }).values[0];
      sheet.rows.push(row);
      return Response.json({ updates: { updatedRange: `'${tab}'!A${sheet.rows.length + 1}` } });
    }

    if (method === "PUT") {
      calls.push({ kind: "values-put", tab, range, method, url: decoded, body: JSON.parse(String(init?.body)) });
      if (opts.failOnTab === tab) return new Response("upstream boom", { status: 500 });
      if (!sheet) return new Response("not found", { status: 404 });
      writeRow(sheet, Number(/(\d+)$/.exec(range)?.[1] ?? "1"), columnIndex(/^[A-Z]+/.exec(range)?.[0] ?? "A"), (JSON.parse(String(init?.body)) as { values: string[][] }).values[0]);
      return Response.json({});
    }

    calls.push({ kind: "values-get", tab, range, method, url: decoded });
    if (opts.failOnTab === tab) return new Response("upstream boom", { status: 500 });
    if (!sheet) return new Response("not found", { status: 404 });
    if (/^[A-Z]+:[A-Z]+$/.test(range)) {
      const index = columnIndex(range.split(":")[0]);
      return Response.json({
        values: [[sheet.header[index] ?? ""], ...sheet.rows.map((row) => [row[index] ?? ""])],
      });
    }
    return Response.json({ values: sheet.header.length > 0 ? [sheet.header] : [] });
  };

  setKpDentalFetch(fetchFn);
  return { calls, applied };
}

/* -------------------------------------------------------------------------- *
 * Estado vivo de la pestaña de campaña (medido): 24 columnas A..X.
 * ------------------------------------------------------------------------ */

const LIVE_CAMPAIGN_HEADER = [
  "FECHA ENTRADA",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
  "CONTACTO WHATSAPP",
  "INTENTO CONTACTO #1",
  "INTENTO CONTACTO #2",
  "INTENTO CONTACTO #3",
  "ENVIO WHATSAPP",
  "¿ AGENDADO ?",
  "RECORDATORIO DE ASISTENCIA 24 H",
  "RECORDATORIO DE ASISTENCIA 3 H",
  "¿ ACUDIÓ ?",
  "¿ COMPRÓ ?",
  "¿ COMPRÓ MÁS ?",
  "OBSERVACIONES",
  "PRESUPUESTO (€)",
  "FACTURACIÓN (€)",
  "ESTADO",
  "OBSERVACIONES POST PRESUPUESTO",
  "ACTUALIZACIÓN SEMANAL",
  "",
  "MOTIVO DE ACTUALIZACIÓN - ESTADO DEL CLIENTE",
];

/** Opciones reales de la fila de referencia (fila 2) de la hoja de la clínica. */
const LIVE_DROPDOWN_OPTIONS: Readonly<Record<string, string[]>> = {
  "¿ AGENDADO ?": ["Sí", "No"],
  "RECORDATORIO DE ASISTENCIA 24 H": ["Pendiente", "Enviado", "Confirmado"],
  "RECORDATORIO DE ASISTENCIA 3 H": ["Pendiente", "Enviado", "Confirmado"],
  "¿ ACUDIÓ ?": ["Sí", "No", "No presentado"],
  "¿ COMPRÓ ?": ["Sí", "No"],
  "¿ COMPRÓ MÁS ?": ["Sí", "No"],
  ESTADO: ["Nuevo", "Contactado", "Agendado", "Asistió", "Compró", "Perdido"],
  "MOTIVO DE ACTUALIZACIÓN - ESTADO DEL CLIENTE": [
    "Sin contacto",
    "No contesta",
    "Interesado",
    "No interesado",
  ],
};

function dropdown(options: string[]): Record<string, unknown> {
  return {
    condition: {
      type: "ONE_OF_LIST",
      values: options.map((value) => ({ userEnteredValue: value })),
    },
    strict: true,
    showCustomUi: true,
  };
}

/** Fila de referencia: la regla de cada desplegable, tal como vive en la hoja. */
function referenceRow(header: string[]): Array<Record<string, unknown> | undefined> {
  return header.map((name) => {
    const options = LIVE_DROPDOWN_OPTIONS[name];
    return options ? dropdown(options) : undefined;
  });
}

/** Cabecera VIVA medida de la pestaña `LEADS` de KP (14 columnas, A..N). */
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
  "NOMBRE Y EDAD DEL NIÑO",
  "CAMPAÑA",
];

function campaignTabs(
  header: string[] = LIVE_CAMPAIGN_HEADER,
  rows: string[][] = [],
): Record<string, FakeTab> {
  // Las tres pestañas de campaña existen en la hoja (una por sede, misma
  // cabecera). Esta fixture les da el MISMO almacén de filas: el enrutado por
  // slug, con pestañas separadas, se prueba en `tests/kp-dental-sedes.test.ts`.
  const campaign: FakeTab = { header: [...header], rows, reference: referenceRow(header) };
  return {
    [KP_DENTAL_TAB]: campaign,
    [KP_SHEET_TAB_MORATALAZ]: campaign,
    [KP_SHEET_TAB_AVASTURIAS]: campaign,
    [kpIngestaTab()]: { header: [...LIVE_INGESTA_HEADER], rows: [] },
  };
}

function rowFor(header: string[], values: Record<string, string>): string[] {
  return header.map((name) => values[name] ?? "");
}

/** Peticiones de la escritura de campaña (`LEADS` y el token quedan fuera). */
function campaignRequests(calls: SheetCall[]): SheetCall[] {
  return calls.filter((call) => call.kind !== "token" && call.tab !== kpIngestaTab());
}

function cellAt(row: string[] | undefined, index: number): string {
  return (row?.[index] ?? "").trim();
}

/** Celdas que cubre la escritura de valores: fila 1-based y columnas 0-based. */
function valuesWriteCells(body: unknown): Array<{ sheetRow: number; columns: number[] }> {
  const data = (body as { data: Array<{ range: string }> }).data;
  return data.map((entry) => {
    const match = /^'(.+)'!([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(entry.range)!;
    const from = columnIndex(match[2]);
    const to = match[4] ? columnIndex(match[4]) : from;
    return {
      sheetRow: Number(match[3]),
      columns: Array.from({ length: to - from + 1 }, (_, i) => from + i),
    };
  });
}

/** Celdas que cubre la escritura de reglas/texto: fila 1-based y columna 0-based. */
function ruleWriteCells(body: unknown): Array<{ sheetRow: number; columnIndex: number }> {
  const requests = (body as { requests: Array<Record<string, any>> }).requests;
  return requests.map((request) => {
    const range = request.updateCells?.range ?? request.setDataValidation?.range;
    return { sheetRow: range.startRowIndex + 1, columnIndex: range.startColumnIndex };
  });
}

const env = (sa: string): Env => ({ SHEET_ID_KP_DENTAL: SHEET_ID, GOOGLE_SA_JSON: sa });

/**
 * Congela el reloj en el instante del lead: la fecha que se escribe es
 * determinista (hora de Madrid de un instante fijo), no la del test run.
 */
function freezeClock(): void {
  vi.useFakeTimers({ now: new Date(FECHA) });
}

/* -------------------------------------------------------------------------- *
 * Vocabulario declarado (lo único que la app nombra: el layout es de la hoja).
 * ------------------------------------------------------------------------ */

describe("S10 · vocabulario de la pestaña de campaña", () => {
  it("la pestaña viva tiene 24 columnas y las ocho de desplegable existen en ella", () => {
    expect(LIVE_CAMPAIGN_HEADER).toHaveLength(24);
    expect(LIVE_CAMPAIGN_HEADER[0]).toBe("FECHA ENTRADA");
    expect(LIVE_CAMPAIGN_HEADER[2]).toBe(KP_NAME_COLUMN_NAME);
    expect(LIVE_CAMPAIGN_HEADER[5]).toBe("CONTACTO WHATSAPP");
    for (const name of KP_CAMPAIGN_DROPDOWN_COLUMNS) {
      expect(LIVE_CAMPAIGN_HEADER).toContain(name);
    }
    expect(KP_CAMPAIGN_DROPDOWN_COLUMNS).toHaveLength(8);
  });

  it("aporta sólo el bloque de contacto y la fórmula del enlace, por NOMBRE", () => {
    const cells = kpCampaignCells(lead, FECHA);
    expect(cells[KP_NAME_COLUMN_NAME]).toBe("Ana Pérez");
    expect(cells["FECHA ENTRADA"]).toBe(FECHA_MADRID);
    expect(cells["EMAIL"]).toBe("ana@example.com");
    // La columna del dueño NO se escribe en el alta: el paso 2 es quien deja
    // ahí la financiación. La app no inventa el valor en el contacto.
    expect(cells["HORARIO PARA LLAMAR / MOTIVO DE CONSULTA"]).toBeUndefined();
    // El ID viaja con el alta: es la clave con la que el paso 2 completa la fila.
    expect(cells["ID"]).toMatch(/^kp-[0-9a-f]{16}$/);
    // Alias vivos de la misma hoja: MÓVIL/TELEFONO y CONTACTO/ENLACE WHATSAPP.
    for (const name of KP_PHONE_COLUMN_NAMES) expect(cells[name]).toBe("+34600111222");
    expect(cells["CONTACTO WHATSAPP"]).toBe(WHATSAPP_LINK_FORMULA);
    expect(cells["ENLACE WHATSAPP"]).toBe(WHATSAPP_LINK_FORMULA);
    // Lista cerrada: ni ID, ni UTMs, ni columnas de la clínica.
    expect(Object.keys(cells).sort()).toEqual(
      [
        "CONTACTO WHATSAPP",
        "EMAIL",
        "ENLACE WHATSAPP",
        "FECHA",
        "FECHA DE ENTRADA",
        "FECHA ENTRADA",
        "ID",
        "MÓVIL",
        "NOMBRE",
        "TELEFONO",
      ].sort(),
    );
  });

  it("la campaña nunca bloquea: vacía, ausente o recortada a 120", () => {
    expect(resolveKpCampaign({ ...lead, utms: {} })).toBe("");
    expect(resolveKpCampaign({ ...lead, utms: { utm_campaign: "   " } })).toBe("");
    expect(resolveKpCampaign({ ...lead, utms: { utm_campaign: "x".repeat(200) } })).toHaveLength(120);
  });

  it("el ID es estable para reintentos, distingue contactos y no expone la PII", () => {
    const first = resolveKpLeadId(lead);
    expect(resolveKpLeadId({ ...lead })).toBe(first);
    expect(resolveKpLeadId({ ...lead, telefono: "+34600999888" })).not.toBe(first);
    expect(first).not.toContain("600111222");
    expect(first).not.toContain("ana@example.com");
    expect(resolveKpLeadId({ ...lead, lead_id: " lead-1 " })).toBe("lead-1");
  });
});

/* -------------------------------------------------------------------------- *
 * S10 · valores legibles (fecha real, franja, teléfono texto, enlace).
 * ------------------------------------------------------------------------ */

describe("S10 · valores legibles de la pestaña de campaña", () => {
  afterEach(() => {
    vi.useRealTimers();
    resetKpDentalFetch();
    clearRateLimit();
  });

  it("la fecha es real y en hora de Madrid: dd/mm/aaaa hh:mm", () => {
    expect(formatKpCampaignDate(FECHA)).toBe(FECHA_MADRID);
    // Verano (CEST, +2): el reloj de Madrid cruza la medianoche.
    expect(formatKpCampaignDate("2026-07-15T22:05:00.000Z")).toBe("16/07/2026 00:05");
    // Un instante inválido no inventa una fecha.
    expect(formatKpCampaignDate("no-es-fecha")).toBe("");
  });

  it("Moratalaz guarda la calificación de financiación en la columna de detalle", async () => {
    // El horario sigue sin preguntarse, pero la situación cerrada de Moratalaz
    // sí viaja a la columna existente de motivo/consulta.
    freezeClock();
    const sa = await makeSaJson();
    const tabs = campaignTabs();
    fakeSheets(tabs);

    const result = await kpDentalAdapter.persistLead(
      {
        ...lead,
        slug: "moratalaz",
        horario: "tarde",
        situacion: "Nómina: Sí · Cuota mensual: Entre 150 y 400 €/mes",
      },
      env(sa),
    );

    // El alta devuelve el ID de la fila; el paso 2 la completa con él.
    expect(typeof (result as { id?: string } | undefined)?.id).toBe("string");
    expect(tabs[KP_DENTAL_TAB].rows).toHaveLength(1);
    const row = tabs[KP_DENTAL_TAB].rows[0];
    expect(cellAt(row, 1)).toBe("Nómina: Sí · Cuota mensual: Entre 150 y 400 €/mes");
    expect(cellAt(row, 2)).toBe("Ana Pérez");
  });

  it("escribe fecha, franja, nombre, email y la fórmula del enlace en la fila 2", async () => {
    freezeClock();
    const sa = await makeSaJson();
    const tabs = campaignTabs();
    const { calls } = fakeSheets(tabs);

    await kpDentalAdapter.persistLead(lead, env(sa));

    const row = tabs[KP_DENTAL_TAB].rows[0];
    // Fecha REAL: USER_ENTERED con el patrón dd/mm/yyyy HH:mm de Madrid.
    const valuesWrite = calls.find((call) => call.kind === "values-update");
    expect(valuesWrite).toBeDefined();
    expect((valuesWrite!.body as { valueInputOption: string }).valueInputOption).toBe("USER_ENTERED");
    expect(cellAt(row, 0)).toBe(FECHA_MADRID);
    // La franja (B) no se escribe: el formulario no la pregunta.
    expect(cellAt(row, 1)).toBe("");
    expect(cellAt(row, 2)).toBe("Ana Pérez");
    expect(cellAt(row, 4)).toBe("ana@example.com");
    // CONTACTO WHATSAPP (índice 5): la misma fórmula HYPERLINK de la hoja.
    expect(cellAt(row, 5)).toBe(WHATSAPP_LINK_FORMULA);
    expect(cellAt(row, 5)).toContain('INDIRECT("D" & ROW())');
    expect(cellAt(row, 5).startsWith("=HYPERLINK(")).toBe(true);
  });

  it("el móvil se escribe como TEXTO: el +34 no se pierde", async () => {
    freezeClock();
    const sa = await makeSaJson();
    const tabs = campaignTabs();
    const { calls } = fakeSheets(tabs);

    await kpDentalAdapter.persistLead(lead, env(sa));

    // El teléfono no viaja en la escritura USER_ENTERED (se volvería un número).
    const valuesWrite = calls.find((call) => call.kind === "values-update")!;
    const covered = valuesWriteCells(valuesWrite.body).flatMap((entry) => entry.columns);
    expect(covered).not.toContain(3); // MÓVIL = columna D: nunca por USER_ENTERED
    // Entra con stringValue: valor textual exacto, sin parseo.
    const batch = calls.find((call) => call.kind === "batch-update")!;
    const updateCells = (batch.body as { requests: Array<Record<string, any>> }).requests.find(
      (request) => request.updateCells,
    )!;
    expect(updateCells.updateCells.rows[0].values[0].userEnteredValue.stringValue).toBe(
      "+34600111222",
    );
    expect(cellAt(tabs[KP_DENTAL_TAB].rows[0], 3)).toBe("+34600111222");
  });

  it("la pestaña LEADS sigue cruda mientras la campaña es legible", async () => {
    freezeClock();
    const sa = await makeSaJson();
    const tabs = campaignTabs();
    const { calls } = fakeSheets(tabs);

    await kpDentalAdapter.persistLead(lead, env(sa));

    const ingesta = tabs[kpIngestaTab()].rows[0];
    const byName = (header: string[], row: string[]) =>
      Object.fromEntries(header.map((name, i) => [name, row[i] ?? ""]));
    const crudo = byName(LIVE_INGESTA_HEADER, ingesta);
    // Crudo y exacto: el instante ISO, sin adornar.
    expect(crudo["FECHA ENTRADA"]).toBe(FECHA);
    // Ninguna landing de KP pregunta horario desde S20: la columna queda vacía
    // en las dos vistas y la app no inventa el valor.
    expect(crudo["HORARIO PARA LLAMAR / MOTIVO DE CONSULTA"]).toBe("");
    expect(crudo["ID"]).toBe(resolveKpLeadId(lead));
    // Y la campaña escribe lo legible: un lead, dos vistas.
    expect(cellAt(tabs[KP_DENTAL_TAB].rows[0], 0)).toBe(FECHA_MADRID);
    expect(cellAt(tabs[KP_DENTAL_TAB].rows[0], 1)).toBe("");
    expect(calls.filter((call) => call.kind === "values-append")).toHaveLength(0);
    expect(
      calls.filter((call) => call.kind === "values-put" && call.tab === kpIngestaTab()),
    ).toHaveLength(1);
  });
});

/* -------------------------------------------------------------------------- *
 * S10 · desplegables como REGLA, con las opciones de la fila de referencia.
 * ------------------------------------------------------------------------ */

describe("S10 · desplegables de la fila destino", () => {
  afterEach(() => {
    vi.useRealTimers();
    resetKpDentalFetch();
    clearRateLimit();
  });

  it("aplica la regla sólo en las ocho columnas, con las opciones de la hoja", async () => {
    freezeClock();
    const sa = await makeSaJson();
    const tabs = campaignTabs();
    const { applied } = fakeSheets(tabs);

    await kpDentalAdapter.persistLead(lead, env(sa));

    expect(applied).toHaveLength(8);
    expect(new Set(applied.map((rule) => rule.sheetRow))).toEqual(new Set([2]));
    for (const rule of applied) {
      const name = LIVE_CAMPAIGN_HEADER[rule.columnIndex];
      expect(KP_CAMPAIGN_DROPDOWN_COLUMNS).toContain(name);
      expect(rule.rule).toEqual(dropdown(LIVE_DROPDOWN_OPTIONS[name]));
    }
    expect(applied.map((rule) => LIVE_CAMPAIGN_HEADER[rule.columnIndex]).sort()).toEqual(
      [...KP_CAMPAIGN_DROPDOWN_COLUMNS].sort(),
    );
  });

  it("no aplica ninguna regla ni escribe valores en las columnas del dueño", async () => {
    freezeClock();
    const sa = await makeSaJson();
    const tabs = campaignTabs();
    const { calls, applied } = fakeSheets(tabs);

    await kpDentalAdapter.persistLead(lead, env(sa));

    const row = tabs[KP_DENTAL_TAB].rows[0];
    // El bloque de la clínica (intentos, recordatorios, presupuesto, estado…) vacío.
    for (const name of [
      "INTENTO CONTACTO #1",
      "ENVIO WHATSAPP",
      "¿ AGENDADO ?",
      "¿ ACUDIÓ ?",
      "ESTADO",
      "PRESUPUESTO (€)",
      "MOTIVO DE ACTUALIZACIÓN - ESTADO DEL CLIENTE",
    ]) {
      const index = LIVE_CAMPAIGN_HEADER.indexOf(name);
      expect(cellAt(row, index)).toBe("");
      expect(applied.some((rule) => rule.columnIndex === index)).toBe(
        (KP_CAMPAIGN_DROPDOWN_COLUMNS as readonly string[]).includes(name),
      );
    }
    // La columna W no tiene nombre: la app no escribe nada ahí nunca.
    expect(cellAt(row, 22)).toBe("");
    // Cero formato en TODA la conversación.
    expect(calls.some((call) => JSON.stringify(call.body ?? "").includes("userEnteredFormat"))).toBe(false);
    expect(calls.some((call) => JSON.stringify(call.body ?? "").includes("numberFormat"))).toBe(false);
  });
});

/* -------------------------------------------------------------------------- *
 * S10 · fila calculada, nunca encima de una fórmula, presupuesto de 3.
 * ------------------------------------------------------------------------ */

describe("S10 · primera fila libre y presupuesto de peticiones", () => {
  afterEach(() => {
    vi.useRealTimers();
    resetKpDentalFetch();
    clearRateLimit();
  });

  it("escribe en la fila 2 cuando la columna NOMBRE está vacía", async () => {
    freezeClock();
    const sa = await makeSaJson();
    const tabs = campaignTabs();
    const { calls } = fakeSheets(tabs);

    await kpDentalAdapter.persistLead(lead, env(sa));

    expect(tabs[KP_DENTAL_TAB].rows).toHaveLength(1);
    const writes = calls.filter((call) => call.kind === "values-update" || call.kind === "batch-update");
    const rows = writes.flatMap((write) =>
      write.kind === "values-update"
        ? valuesWriteCells(write.body).map((entry) => entry.sheetRow)
        : ruleWriteCells(write.body).map((entry) => entry.sheetRow),
    );
    expect(new Set(rows)).toEqual(new Set([2]));
  });

  it("pone la fila justo debajo del último NOMBRE con contenido", async () => {
    freezeClock();
    const sa = await makeSaJson();
    const rows = [
      rowFor(LIVE_CAMPAIGN_HEADER, { NOMBRE: "Lead 1", MÓVIL: "600000001" }),
      rowFor(LIVE_CAMPAIGN_HEADER, { NOMBRE: "Lead 2", MÓVIL: "600000002" }),
    ];
    const tabs = campaignTabs(LIVE_CAMPAIGN_HEADER, rows);
    const { calls } = fakeSheets(tabs);

    await kpDentalAdapter.persistLead(lead, env(sa));

    expect(tabs[KP_DENTAL_TAB].rows).toHaveLength(3);
    expect(cellAt(tabs[KP_DENTAL_TAB].rows[2], 2)).toBe("Ana Pérez");
    // Dos leads con NOMBRE ⇒ la fila libre es la 4 en las dos escrituras.
    const valuesWrite = calls.find((call) => call.kind === "values-update")!;
    expect(new Set(valuesWriteCells(valuesWrite.body).map((entry) => entry.sheetRow))).toEqual(
      new Set([4]),
    );
    const rulesWrite = calls.find((call) => call.kind === "batch-update")!;
    expect(new Set(ruleWriteCells(rulesWrite.body).map((entry) => entry.sheetRow))).toEqual(
      new Set([4]),
    );
    // Los leads anteriores no se tocan.
    expect(cellAt(tabs[KP_DENTAL_TAB].rows[0], 2)).toBe("Lead 1");
    expect(cellAt(tabs[KP_DENTAL_TAB].rows[1], 2)).toBe("Lead 2");
  });

  it("nunca escribe encima de una fórmula ni de un dato del dueño", async () => {
    freezeClock();
    const sa = await makeSaJson();
    const rows = [
      rowFor(LIVE_CAMPAIGN_HEADER, {
        "CONTACTO WHATSAPP": WHATSAPP_LINK_FORMULA,
        EMAIL: "clinica@kp.es",
      }),
    ];
    const tabs = campaignTabs(LIVE_CAMPAIGN_HEADER, rows);
    const { calls } = fakeSheets(tabs);

    await kpDentalAdapter.persistLead(lead, env(sa));

    const row = tabs[KP_DENTAL_TAB].rows[0];
    // La fórmula y el dato de la clínica quedan como estaban.
    expect(cellAt(row, 5)).toBe(WHATSAPP_LINK_FORMULA);
    expect(cellAt(row, 4)).toBe("clinica@kp.es");
    // Y la app rellena lo suyo.
    expect(cellAt(row, 0)).toBe(FECHA_MADRID);
    expect(cellAt(row, 2)).toBe("Ana Pérez");
    const valuesWrite = calls.find((call) => call.kind === "values-update")!;
    const ranges = (valuesWrite.body as { data: Array<{ range: string }> }).data.map(
      (entry) => entry.range,
    );
    // Sólo los runs de A y C (fecha y nombre): ni el email (E) ni la fórmula
    // (F) se reescriben, y la franja (B) ya no se escribe.
    expect(ranges).toEqual([`'${KP_DENTAL_TAB}'!A2`, `'${KP_DENTAL_TAB}'!C2`]);
  });

  it("gasta exactamente 3 peticiones: lectura, valores y reglas", async () => {
    freezeClock();
    const sa = await makeSaJson();
    const tabs = campaignTabs();
    const { calls } = fakeSheets(tabs);

    await kpDentalAdapter.persistLead(lead, env(sa));

    const campaign = campaignRequests(calls);
    expect(campaign.map((call) => call.kind)).toEqual(["grid", "values-update", "batch-update"]);
    // Una sola lectura, de la cabecera + fila de referencia + columna NOMBRE.
    const grid = campaign[0];
    expect(grid.range).toBe("A1:AN2000");
    expect(grid.url).toContain("includeGridData=true");
    // Escritura de valores: A (fecha), C (nombre) y E..F (email, enlace).
    // MÓVIL (D) no está: va como stringValue en la petición de reglas. La
    // franja (B) tampoco: el formulario de KP no pregunta horario.
    expect(
      (campaign[1].body as { data: Array<{ range: string }> }).data.map((entry) => entry.range),
    ).toEqual([
      `'${KP_DENTAL_TAB}'!A2`,
      `'${KP_DENTAL_TAB}'!C2`,
      `'${KP_DENTAL_TAB}'!E2:F2`,
    ]);
    expect((campaign[2].body as { requests: unknown[] }).requests).toHaveLength(9);
    // Sin append (con la hoja formateada entera se va al fondo) y sin cabecera.
    expect(campaign.some((call) => call.kind === "values-append")).toBe(false);
    expect(campaign.some((call) => call.kind === "values-put")).toBe(false);
  });

  it("una cabecera sin teléfono ya no tira el alta: escribe el resto y avisa", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const sa = await makeSaJson();
    const header = LIVE_CAMPAIGN_HEADER.filter((name) => name !== "MÓVIL");
    const tabs = campaignTabs(header);
    const { calls } = fakeSheets(tabs);

    // Regla de la casa: la columna ausente se avisa, el alta NO se pierde.
    const result = await kpDentalAdapter.persistLead(lead, env(sa));
    expect(result).toMatchObject({ id: expect.any(String) });

    const aviso = warn.mock.calls.find((call) => call[0] === "kp_dental_leads_columnas_faltantes");
    expect(aviso).toBeDefined();
    expect(aviso?.[1]).toEqual([...KP_PHONE_COLUMN_NAMES]);

    // Se escribe lo que la hoja permite: fecha (A) y el tramo contiguo
    // nombre/email/enlace (C:E). El teléfono no tiene columna y no se inventa.
    const written = campaignRequests(calls).find((call) => call.kind === "values-update");
    const ranges = (written!.body as { data: Array<{ range: string }> }).data.map(
      (entry) => entry.range,
    );
    expect(ranges).toEqual([`'${KP_DENTAL_TAB}'!A2`, `'${KP_DENTAL_TAB}'!C2:E2`]);
    expect(tabs[KP_DENTAL_TAB].rows[0][2]).toBe("Ana Pérez");
    expect(tabs[KP_DENTAL_TAB].header).toEqual(header);
    // La ingesta sigue escribiendo su fila: el alta está completa.
    expect(tabs[kpIngestaTab()].rows).toHaveLength(1);
    warn.mockRestore();
  });

  it("una fila 1 vacía falla con 502 y no adivina ningún layout", async () => {
    const sa = await makeSaJson();
    const tabs = campaignTabs([]);
    const { calls } = fakeSheets(tabs);

    await expect(kpDentalAdapter.persistLead(lead, env(sa))).rejects.toThrow(
      `sheets_header_mismatch:${KP_DENTAL_TAB} missing (header)`,
    );
    expect(calls.filter((call) => call.kind !== "token" && call.kind !== "grid")).toHaveLength(0);

    const res = await handleLeadRequest(
      {
        clinic: "kp-dental",
        nombre: "Ana Pérez",
        telefono: "600111222",
        email: "ana@example.com",
        horario: "tarde",
        slug: "impl",
        consent: true,
      },
      env(sa),
      kpDentalAdapter,
    );
    expect(res.status).toBe(502);
    expect(String(res.json.error)).toContain(`sheets_header_mismatch:${KP_DENTAL_TAB}`);
  });

  it("sin SHEET_ID_KP_DENTAL en el entorno usa la hoja declarada en el código", async () => {
    const sa = await makeSaJson();
    const { calls } = fakeSheets(campaignTabs());

    await kpDentalAdapter.persistLead(lead, { GOOGLE_SA_JSON: sa });

    expect(calls.length).toBeGreaterThan(0);
    const hojas = calls.filter((c) => c.url.includes("sheets.googleapis.com"));
    expect(hojas.length).toBeGreaterThan(0);
    expect(hojas.every((c) => c.url.includes(KP_DENTAL_SHEET_ID_DEFAULT))).toBe(true);
  });

  it("SHEETS_MOCK=1 no toca Google (stub local)", async () => {
    const { calls } = fakeSheets(campaignTabs());
    await expect(kpDentalAdapter.persistLead(lead, { SHEETS_MOCK: "1" })).resolves.toBeUndefined();
    expect(calls).toHaveLength(0);
  });
});

/* -------------------------------------------------------------------------- *
 * S4 · registro de la planilla.
 * ------------------------------------------------------------------------ */

describe("S4 · registro de la planilla", () => {
  it("declara la hoja, la cola de implantes y su ingesta en el contrato", () => {
    const entry = clinicSheet("kp-dental");
    expect(entry).toBeDefined();
    expect(entry!.sheetId).toBe(SHEET_ID);
    expect(entry!.ingestaTab).toBe("LEADS");
    expect(entry!.queues.map((queue) => queue.tab)).toEqual([KP_DENTAL_TAB]);
    // S20 · el formulario de KP ya no pregunta horario ni motivo, así que la
    // columna deja de ser obligatoria y el dueño puede borrarla de la hoja.
    expect(entry!.queues[0].identity).toEqual({});
  });

  it("el adaptador de la clínica es el de KP, no el genérico", () => {
    expect(adapterFor("kp-dental")).toBe(kpDentalAdapter);
  });
});

/* -------------------------------------------------------------------------- *
 * S9 · dual-write a la ingesta consolidada `LEADS`.
 * ------------------------------------------------------------------------ */

describe("S9 · dual-write a la ingesta consolidada LEADS", () => {
  afterEach(() => {
    vi.useRealTimers();
    resetKpDentalFetch();
    clearRateLimit();
    vi.restoreAllMocks();
  });

  it("toma el nombre de la pestaña del contrato y la cabecera viva por NOMBRE", () => {
    const entry = clinicSheet("kp-dental");
    expect(entry!.ingestaTab).toBe("LEADS");
    expect(kpIngestaTab()).toBe("LEADS");
    expect(kpIngestaTab()).toBe(entry!.ingestaTab);
    // Vocabulario declarado: base universal (12), sin horario/motivo porque el
    // formulario ya no lo pregunta (S20). La hoja puede conservar la columna:
    // se alinea por nombre y, si está, se deja vacía.
    const declarado = kpIngestaHeader();
    expect(declarado).not.toContain("HORARIO PARA LLAMAR / MOTIVO DE CONSULTA");
    // El contrato es el orden de la hoja viva SIN las columnas que no declara
    // (el motivo del dueño y el niño, que sólo pinta la hoja): misma secuencia,
    // `CAMPAÑA` última.
    expect(declarado).toEqual(
      LIVE_INGESTA_HEADER.filter(
        (name) =>
          name !== "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA" &&
          name !== "NOMBRE Y EDAD DEL NIÑO",
      ),
    );
    expect(LIVE_INGESTA_HEADER[12]).toBe("NOMBRE Y EDAD DEL NIÑO");
    expect(LIVE_INGESTA_HEADER[13]).toBe("CAMPAÑA");
  });

  it("escribe el lead en LEADS_IMPLANTES y en LEADS con el mismo ID y sus UTMs", async () => {
    const sa = await makeSaJson();
    const tabs = campaignTabs();
    const { calls } = fakeSheets(tabs);

    await kpDentalAdapter.persistLead(
      {
        ...lead,
        utms: {
          utm_source: "meta",
          utm_medium: "cpc",
          utm_campaign: "implantes-madrid",
          utm_content: "ad-1",
          utm_term: "adset-1",
        },
      },
      env(sa),
    );

    // La ingesta escribe con `values` en un rango explícito que empieza en A:
    // nunca `values.append` (medido: con la pestaña ocupada arranca fuera de A).
    const ingestaWrites = calls.filter(
      (call) => call.kind === "values-put" && call.tab === kpIngestaTab(),
    );
    expect(ingestaWrites).toHaveLength(1);
    const ingestaRow = (ingestaWrites[0].body as { values: string[][] }).values[0];
    const byName = (header: string[], row: string[]) =>
      Object.fromEntries(header.map((name, i) => [name, row[i] ?? ""]));
    const crudo = byName(LIVE_INGESTA_HEADER, ingestaRow);

    expect(crudo["ID"]).toBe(resolveKpLeadId({ ...lead }));
    expect(crudo["NOMBRE"]).toBe("Ana Pérez");
    expect(crudo["MÓVIL"]).toBe("+34600111222");
    expect(crudo["EMAIL"]).toBe("ana@example.com");
    expect(crudo["SLUG"]).toBe("impl");
    expect(crudo["UTM_SOURCE"]).toBe("meta");
    expect(crudo["UTM_MEDIUM"]).toBe("cpc");
    expect(crudo["UTM_CAMPAIGN"]).toBe("implantes-madrid");
    expect(crudo["UTM_CONTENT"]).toBe("ad-1");
    expect(crudo["UTM_TERM"]).toBe("adset-1");
    // `CAMPAÑA` no repite el id: con un id que nadie puede verificar en el repo
    // la celda muestra el id crudo, así que la campaña sigue siendo visible y
    // nunca se inventa un nombre.
    expect(crudo["CAMPAÑA"]).toBe("implantes-madrid");
    expect(crudo["HORARIO PARA LLAMAR / MOTIVO DE CONSULTA"]).toBe("");
    expect(crudo["NOMBRE Y EDAD DEL NIÑO"]).toBe("");
    expect(crudo["FECHA ENTRADA"]).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(ingestaRow).toHaveLength(LIVE_INGESTA_HEADER.length);

    // Las dos pestañas guardan la fila, y la ingesta va de A al ancho vivo.
    expect(tabs[kpIngestaTab()].rows).toHaveLength(1);
    expect(tabs[KP_DENTAL_TAB].rows).toHaveLength(1);
    expect(ingestaWrites[0].range).toBe(`A2:${toColLetters(LIVE_INGESTA_HEADER.length)}2`);
    expect(ingestaWrites[0].url).not.toContain(":append");
  });

  it("`CAMPAÑA` lleva el nombre legible del id verificado", async () => {
    const sa = await makeSaJson();
    const tabs = campaignTabs();
    const { calls } = fakeSheets(tabs);

    await kpDentalAdapter.persistLead(
      { ...lead, utms: { ...lead.utms, utm_campaign: KNOWN_CAMPAIGN_ID } },
      env(sa),
    );

    const ingestaWrites = calls.filter(
      (call) => call.kind === "values-put" && call.tab === kpIngestaTab(),
    );
    expect(ingestaWrites).toHaveLength(1);
    const ingestaRow = (ingestaWrites[0].body as { values: string[][] }).values[0];
    expect(ingestaRow).toHaveLength(LIVE_INGESTA_HEADER.length);

    // `UTM_CAMPAIGN` conserva el id crudo; `CAMPAÑA` muestra el nombre legible.
    expect(ingestaRow[LIVE_INGESTA_HEADER.indexOf("UTM_CAMPAIGN")]).toBe(KNOWN_CAMPAIGN_ID);
    expect(ingestaRow[LIVE_INGESTA_HEADER.indexOf("CAMPAÑA")]).toBe(KNOWN_CAMPAIGN_LABEL);
    expect(tabs[kpIngestaTab()].rows[0][LIVE_INGESTA_HEADER.indexOf("CAMPAÑA")]).toBe(
      KNOWN_CAMPAIGN_LABEL,
    );
  });

  it("mapea la columna del niño cuando la cabecera viva la declara", async () => {
    const sa = await makeSaJson();
    const { calls } = fakeSheets(campaignTabs());

    await kpDentalAdapter.persistLead({ ...lead, hijo: "Marta, 9 años" }, env(sa));

    const ingestaRow = (calls.find(
      (call) => call.kind === "values-put" && call.tab === kpIngestaTab(),
    )!.body as {
      values: string[][];
    }).values[0];
    expect(ingestaRow[LIVE_INGESTA_HEADER.indexOf("NOMBRE Y EDAD DEL NIÑO")]).toBe(
      "Marta, 9 años",
    );
  });

  it("un fallo de la ingesta no pierde el lead ni hace fallar la petición", async () => {
    freezeClock();
    const sa = await makeSaJson();
    const tabs = campaignTabs();
    const { calls } = fakeSheets(tabs, { failOnTab: "LEADS" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const res = await handleLeadRequest(
      {
        clinic: "kp-dental",
        nombre: "Ana Pérez",
        telefono: "600111222",
        email: "ana@example.com",
        horario: "tarde",
        slug: "impl",
        consent: true,
        utms: { utm_source: "meta", utm_medium: "cpc", utm_campaign: "implantes-madrid" },
      },
      env(sa),
      kpDentalAdapter,
      { fetchFn: (async () => new Response(null, { status: 204 })) as unknown as typeof fetch },
    );

    expect(res.status).toBe(200);
    expect(res.json).toEqual({
      ok: true,
      redirect: "/gracias?lead_ok=1",
      lead_id: expect.stringMatching(/^kp-[0-9a-f]{16}$/),
    });

    // La cola de campaña sí quedó escrita: la fuente de verdad nunca se pierde.
    expect(tabs[KP_DENTAL_TAB].rows).toHaveLength(1);
    const row = tabs[KP_DENTAL_TAB].rows[0];
    expect(cellAt(row, 2)).toBe("Ana Pérez");
    expect(cellAt(row, 0)).toBe(FECHA_MADRID);

    // La ingesta falló y quedó registrada, pero no rompió nada más.
    expect(tabs[kpIngestaTab()].rows).toHaveLength(0);
    expect(
      calls.filter(
        (call) =>
          call.tab === kpIngestaTab() &&
          (call.kind === "values-append" || call.kind === "values-put"),
      ),
    ).toHaveLength(0);
    expect(
      warn.mock.calls.some((args) => String(args[0]).includes("kp_dental_leads_ingesta_error")),
    ).toBe(true);
  });
});

describe("S7 · aviso por email desde el servidor", () => {
  afterEach(() => {
    resetKpDentalFetch();
    clearRateLimit();
  });

  it("suma el buzón de la clínica a los destinatarios internos", () => {
    const to = resolveNotifyTo("kp-dental");
    expect(to).toContain("info@kpdental.es");
    expect(to.split(",")).toEqual(expect.arrayContaining(DEFAULT_NOTIFY_TO.split(",")));
  });

  it("envía un único aviso BREVO con el código de asunto propio de KP", async () => {
    clearRateLimit();
    const brevo: Array<{ url: string; init: RequestInit }> = [];
    const fetchFn = (async (url: string, init: RequestInit = {}) => {
      if (url.includes("api.brevo.com")) {
        brevo.push({ url, init });
        return new Response(null, { status: 201 });
      }
      return new Response(null, { status: 204 });
    }) as unknown as typeof fetch;

    const res = await handleLeadRequest(
      {
        clinic: "kp-dental",
        nombre: "Ana Pérez",
        telefono: "600111222",
        email: "ana@example.com",
        horario: "tarde",
        slug: "impl",
        consent: true,
      },
      { BREVO_API_KEY: "brevo-test" } as Env,
      okAdapter,
      { ip: "10.77.0.1", fetchFn },
    );

    expect(res.status).toBe(200);
    expect(brevo).toHaveLength(1);
    expect(brevo[0].url).toBe("https://api.brevo.com/v3/smtp/email");
    const body = JSON.parse(String(brevo[0].init.body)) as {
      subject: string;
      to: Array<{ email: string }>;
      textContent: string;
    };
    // Código propio de la clínica + código de la landing.
    expect(body.subject).toContain("KP");
    expect(body.subject).toContain("IMP");
    expect(body.subject).not.toContain("GOI");
    expect(body.to.map((r) => r.email)).toContain("info@kpdental.es");
    expect(body.textContent).toContain("Ana Pérez");
    expect(body.textContent).toContain("600111222");
  });
});

describe("S6 · cierre en el /gracias genérico", () => {
  it("redirige a /gracias?lead_ok=1 (la misma tarjeta y el mismo píxel ya cableados)", () => {
    expect(redirectFor("kp-dental", undefined, "impl")).toBe("/gracias?lead_ok=1");
  });
});

describe("S3 · formulario de paciente mínimo", () => {
  const form = read("src/components/FormLeadKp.astro");

  it("pide nombre y móvil obligatorios, email opcional y consentimiento", () => {
    expect(form).toMatch(/name="nombre"[\s\S]*?required/);
    expect(form).toMatch(/name="telefono"[\s\S]*?required/);
    expect(form).toContain('name="email"');
    // El consentimiento es informativo ("al enviar aceptas la política"), sin
    // checkbox: viaja como hidden con value="on".
    expect(form).toContain('<input name="consent" type="hidden" value="on" />');
    expect(form).not.toContain('type="checkbox"');
  });

  it("enlaza la política de privacidad que sirve /privacidad", () => {
    expect(form).toContain('const privacyHref = "/privacidad";');
    expect(form).toContain("href={privacyHref}");
  });

  it("recupera los errores en una pantalla amarilla con aviso accesible y el mismo formulario", () => {
    expect(form).toContain("Ups, no hemos podido enviar tus datos");
    expect(form).toContain("data-kp-error-screen-header");
    expect(form).toContain('background: #ffdd57 !important');
    expect(form).toContain('background: #44447f !important');
    expect(form).toContain('gap: 0.75rem !important');
    expect(form).toContain('margin-top: 1rem !important');
    expect(form).toContain('form.classList.add("kp-error-screen")');
  });

  it("usa los placeholders breves en mayúsculas por defecto", () => {
    expect(form).toContain('namePlaceholder = "TU NOMBRE"');
    expect(form).toContain('phonePlaceholder = "TELÉFONO"');
    expect(form).toContain('emailPlaceholder = "EMAIL (opcional)"');
  });

  it("mantiene un solo paso y usa radios cerrados en vez de texto libre", () => {
    const names = [...form.matchAll(/name="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(names)).toEqual(
      new Set(["nombre", "telefono", "email", "nomina", "forma_pago", "cuota_mensual", "consent", "hp"]),
    );
    // Sin campo de texto libre (Meta/RGPD) ni horario: un solo paso.
    expect(form).not.toContain("<textarea");
    expect(form).not.toContain('name="situacion"');
    expect(form).not.toContain('name="horario"');
    expect(form).not.toContain("progressive");
    expect(form.toLowerCase()).not.toContain("<select");
  });
});
