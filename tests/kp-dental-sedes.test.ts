/**
 * KP Dental · dos sedes, una pestaña de campaña por landing (S5).
 *
 * La hoja de la clínica tiene TRES pestañas de campaña medidas en el mismo
 * archivo, las tres con la misma cabecera de 24 columnas:
 *
 * - `🟩 LEADS_MORATALAZ`   (gid 1016204799) → `/moratalaz`
 * - `⭕ LEADS_AVASTURIAS`  (gid 1674674262) → `/av-asturias`
 * - `LEADS_IMPLANTES`      (gid 601823586)  → cualquier otro slug (`impl`, hoy)
 *
 * El adaptador no cambia de comportamiento: sólo cambia A QUÉ pestaña apunta.
 * Lo que se fija aquí es el enrutado por slug, los nombres EXACTOS (con emoji)
 * y que una pestaña inexistente falle en vez de escribir en otra.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  KP_DENTAL_TAB,
  KP_SHEET_TAB_AVASTURIAS,
  KP_SHEET_TAB_MORATALAZ,
  kpDentalAdapter,
  kpIngestaTab,
  resetKpDentalFetch,
  resolveKpTab,
  setKpDentalFetch,
} from "../functions/api/adapters/kp-dental";
import type { FetchLike } from "../functions/api/adapters/sheets";
import { toColLetters } from "../functions/api/adapters/sheets";
import type { Env, LeadRow } from "../functions/api/adapters/base";

const SHEET_ID = "1rx9kyOhd6Rv8gg_BVhO3S5zvN95HYpCjwMK6C3nOE4U";
/** Instante fijo de entrada: 10:20 UTC = 11:20 en Madrid (CET). */
const FECHA = "2026-11-06T10:20:30.400Z";
const FECHA_MADRID = "06/11/2026 11:20";

/**
 * Id de campaña verificado en este repositorio: `campaigns/planes/goi-alineadores.yaml`
 * ("la campaña 120250361176390097") y su nombre leído de la API viva en
 * `tests/campana-dry-run.test.ts`. `CAMPAÑA` resuelve el nombre a partir del id,
 * así que el mismo id vale en cualquier sede y en cualquier clínica.
 */
const KNOWN_CAMPAIGN_ID = "120250361176390097";
const KNOWN_CAMPAIGN_LABEL = "GOI | ALINEADORES | ABO 15 | Landing | NOV2026";

/** gids medidos de las tres pestañas de campaña y de la ingesta. */
const GID_MORATALAZ = 1016204799;
const GID_AVASTURIAS = 1674674262;
const GID_IMPLANTES = 601823586;
const GID_INGESTA = 601823587;

/** Cabecera viva de las TRES pestañas de campaña: 24 columnas A..X. */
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

/** Cabecera viva de la ingesta consolidada `LEADS` (14 columnas, A..N). */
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

/** Regla de la fila de referencia (fila 2), igual en las tres pestañas. */
function referenceRow(header: string[]): Array<Record<string, unknown> | undefined> {
  const conDropdown = new Set([
    "¿ AGENDADO ?",
    "RECORDATORIO DE ASISTENCIA 24 H",
    "RECORDATORIO DE ASISTENCIA 3 H",
    "¿ ACUDIÓ ?",
    "¿ COMPRÓ ?",
    "¿ COMPRÓ MÁS ?",
    "ESTADO",
    "MOTIVO DE ACTUALIZACIÓN - ESTADO DEL CLIENTE",
  ]);
  return header.map((name) => (conDropdown.has(name) ? dropdown(["Sí", "No"]) : undefined));
}

/* -------------------------------------------------------------------------- *
 * Hoja en memoria: token, `spreadsheets.get` con grid data, `values:batchUpdate`,
 * `spreadsheets:batchUpdate` y `values` GET/POST. El `get` devuelve TODAS las
 * pestañas del archivo (como Google): la que pide el adaptador se resuelve por
 * TÍTULO, así que un nombre mal escrito no encuentra nada.
 * ------------------------------------------------------------------------ */

interface FakeTab {
  header: string[];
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

function gridCells(tab: FakeTab): Array<{ values: Array<Record<string, unknown>> }> {
  const rows: Array<{ values: Array<Record<string, unknown>> }> = [
    {
      values: tab.header.map((name) => (name ? { userEnteredValue: { stringValue: name } } : {})),
    },
  ];
  const lastRow = Math.max(tab.rows.length + 1, 2);
  for (let sheetRow = 2; sheetRow <= lastRow; sheetRow++) {
    const values = tab.rows[sheetRow - 2] ?? [];
    const width = Math.max(tab.header.length, values.length);
    const cells: Array<Record<string, unknown>> = [];
    for (let column = 0; column < width; column++) {
      const cell: Record<string, unknown> = {};
      const value = values[column];
      if (value !== undefined && value !== "") cell.userEnteredValue = { stringValue: value };
      const rule = sheetRow === 2 ? referenceRow(tab.header)[column] : undefined;
      if (rule) cell.dataValidation = rule;
      cells.push(cell);
    }
    rows.push({ values: cells });
  }
  return rows;
}

function fakeSheets(tabs: Record<string, FakeTab>) {
  const calls: SheetCall[] = [];
  const gids = new Map<string, number>([
    [KP_SHEET_TAB_MORATALAZ, GID_MORATALAZ],
    [KP_SHEET_TAB_AVASTURIAS, GID_AVASTURIAS],
    [KP_DENTAL_TAB, GID_IMPLANTES],
    [kpIngestaTab(), GID_INGESTA],
  ]);
  const tabByGid = new Map<number, string>([...gids].map(([tab, gid]) => [gid, tab]));

  const writeRow = (tab: FakeTab, sheetRow: number, startColumn: number, values: string[]) => {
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
      return Response.json({
        sheets: Object.entries(tabs).map(([title, sheet]) => ({
          properties: { title, sheetId: gids.get(title) ?? 0 },
          data: [{ rowData: title === tab ? gridCells(sheet) : [] }],
        })),
      });
    }

    if (decoded.includes("/values:batchUpdate")) {
      const body = JSON.parse(String(init?.body)) as {
        valueInputOption?: string;
        data: Array<{ range: string; values: string[][] }>;
      };
      calls.push({ kind: "values-update", method, url: decoded, body });
      for (const entry of body.data) {
        const match = /^'(.+)'!([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(entry.range);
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
        if (request.updateCells) {
          const range = request.updateCells.range as {
            sheetId: number;
            startRowIndex: number;
            startColumnIndex: number;
          };
          const tab = tabByGid.get(range.sheetId);
          if (!tab || !tabs[tab]) return new Response("unknown sheet", { status: 400 });
          const value = request.updateCells.rows[0].values[0].userEnteredValue.stringValue as string;
          writeRow(tabs[tab], range.startRowIndex + 1, range.startColumnIndex, [value]);
        }
      }
      return Response.json({ spreadsheetId: SHEET_ID, replies: [] });
    }

    const afterValues = decoded.slice(decoded.indexOf("/values/") + "/values/".length);
    const append = afterValues.includes(":append");
    const raw = append
      ? afterValues.slice(0, afterValues.indexOf(":append"))
      : afterValues.split("?")[0];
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
      sheet.rows.push((JSON.parse(String(init?.body)) as { values: string[][] }).values[0]);
      return Response.json({ updates: { updatedRange: `'${tab}'!A2` } });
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
    if (/^[A-Z]+:[A-Z]+$/.test(range)) {
      const index = columnIndex(range.split(":")[0]);
      return Response.json({
        values: [[sheet.header[index] ?? ""], ...sheet.rows.map((row) => [row[index] ?? ""])],
      });
    }
    return Response.json({ values: sheet.header.length > 0 ? [sheet.header] : [] });
  };

  setKpDentalFetch(fetchFn);
  return { calls };
}

/** Las tres pestañas de campaña de la hoja, todas vacías. */
function allCampaignTabs(): Record<string, FakeTab> {
  const tabs: Record<string, FakeTab> = {
    [kpIngestaTab()]: { header: [...LIVE_INGESTA_HEADER], rows: [] },
  };
  for (const name of [KP_SHEET_TAB_MORATALAZ, KP_SHEET_TAB_AVASTURIAS, KP_DENTAL_TAB]) {
    tabs[name] = { header: [...LIVE_CAMPAIGN_HEADER], rows: [] };
  }
  return tabs;
}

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
  return JSON.stringify({ client_email: "test@proj.iam.gserviceaccount.com", private_key: pem });
}

const env = (sa: string, extra: Env = {}): Env => ({
  SHEET_ID_KP_DENTAL: SHEET_ID,
  GOOGLE_SA_JSON: sa,
  ...extra,
});

/** Peticiones de la escritura de campaña (`LEADS` y el token quedan fuera). */
function campaignRequests(calls: SheetCall[]): SheetCall[] {
  return calls.filter((call) => call.kind !== "token" && call.tab !== kpIngestaTab());
}

/** Tab de cada rango A1 enviado en la escritura de valores. */
function valueWriteTabs(body: unknown): string[] {
  const data = (body as { data: Array<{ range: string }> }).data;
  return data.map((entry) => /^'(.+?)'!/.exec(entry.range)![1]);
}

function cellAt(row: string[] | undefined, column: number): string {
  return (row?.[column] ?? "").trim();
}

function freezeClock(): void {
  vi.useFakeTimers({ now: new Date(FECHA) });
}

afterEach(() => {
  vi.useRealTimers();
  resetKpDentalFetch();
});

/* -------------------------------------------------------------------------- *
 * S5 · las tres pestañas del archivo, con su nombre EXACTO.
 * ------------------------------------------------------------------------ */

describe("S5 · nombres exactos de las pestañas de campaña", () => {
  it("escribe el nombre literal, emoji incluido", () => {
    expect(KP_SHEET_TAB_MORATALAZ).toBe("🟩 LEADS_MORATALAZ");
    expect(KP_SHEET_TAB_AVASTURIAS).toBe("⭕ LEADS_AVASTURIAS");
    // El emoji delante del nombre, no en medio: el resto es el nombre del tab.
    expect([...KP_SHEET_TAB_MORATALAZ].slice(1).join("")).toBe(" LEADS_MORATALAZ");
    expect([...KP_SHEET_TAB_AVASTURIAS].slice(1).join("")).toBe(" LEADS_AVASTURIAS");
    // La pestaña histórica sigue siendo el destino de las landings sin sede.
    expect(KP_DENTAL_TAB).toBe("LEADS_IMPLANTES");
  });
});

/* -------------------------------------------------------------------------- *
 * S5 · enrutado por slug.
 * ------------------------------------------------------------------------ */

describe("S5 · resolución de la pestaña por slug", () => {
  it("manda cada sede a su pestaña y el resto a LEADS_IMPLANTES", () => {
    expect(resolveKpTab("moratalaz")).toBe(KP_SHEET_TAB_MORATALAZ);
    expect(resolveKpTab("av-asturias")).toBe(KP_SHEET_TAB_AVASTURIAS);
    expect(resolveKpTab("impl")).toBe(KP_DENTAL_TAB);
  });

  it("un slug desconocido, vacío o ausente cae en LEADS_IMPLANTES", () => {
    for (const slug of ["avasturias", "landing-nueva", "moratalaz-2", "", "   ", undefined]) {
      expect(resolveKpTab(slug, {})).toBe(KP_DENTAL_TAB);
    }
    // El slug no se adivina por prefijo ni por parecido.
    expect(resolveKpTab("AV-ASTURIAS")).toBe(KP_DENTAL_TAB);
  });

  it("el código decide la pestaña de cada sede: ninguna variable la redirige", () => {
    expect(resolveKpTab("moratalaz")).toBe(
      KP_SHEET_TAB_MORATALAZ,
    );
    expect(resolveKpTab("av-asturias")).toBe(
      KP_SHEET_TAB_AVASTURIAS,
    );
    expect(resolveKpTab("impl")).toBe(KP_DENTAL_TAB);
  });
});

/* -------------------------------------------------------------------------- *
 * S5 · la fila cae en la pestaña de su sede (y sólo en ella).
 * ------------------------------------------------------------------------ */

describe("S5 · escritura en la pestaña de la sede", () => {
  const casos = [
    { slug: "moratalaz", tab: KP_SHEET_TAB_MORATALAZ, gid: GID_MORATALAZ },
    { slug: "av-asturias", tab: KP_SHEET_TAB_AVASTURIAS, gid: GID_AVASTURIAS },
    { slug: "impl", tab: KP_DENTAL_TAB, gid: GID_IMPLANTES },
  ] as const;

  for (const caso of casos) {
    it(`/  ${caso.slug} → ${caso.tab}`, async () => {
      freezeClock();
      const sa = await makeSaJson();
      const tabs = allCampaignTabs();
      const { calls } = fakeSheets(tabs);

      await kpDentalAdapter.persistLead({ ...lead, slug: caso.slug }, env(sa));

      // La fila está en su pestaña, con el mismo contenido de siempre.
      expect(tabs[caso.tab].rows).toHaveLength(1);
      const row = tabs[caso.tab].rows[0];
      expect(cellAt(row, 0)).toBe(FECHA_MADRID);
      // Columna del dueño: el formulario de KP es de un solo paso (S20) y no
      // pregunta horario, así que la app no inventa un valor.
      expect(cellAt(row, 1)).toBe("");
      expect(cellAt(row, 2)).toBe("Ana Pérez");
      expect(cellAt(row, 3)).toBe("+34600111222");
      expect(cellAt(row, 4)).toBe("ana@example.com");
      expect(cellAt(row, 5).startsWith("=HYPERLINK(")).toBe(true);

      // Y en NINGUNA otra: las hermanas quedan vírgenes.
      for (const otra of [KP_SHEET_TAB_MORATALAZ, KP_SHEET_TAB_AVASTURIAS, KP_DENTAL_TAB]) {
        if (otra !== caso.tab) expect(tabs[otra].rows).toHaveLength(0);
      }

      // La lectura es de SU pestaña y las tres peticiones van a esa pestaña.
      const campaign = campaignRequests(calls);
      expect(campaign.map((call) => call.kind)).toEqual(["grid", "values-update", "batch-update"]);
      expect(campaign[0].tab).toBe(caso.tab);
      // Tres runs contiguos: fecha (A), nombre (C) y email+enlace (E..F). La
      // columna del horario (B) queda fuera porque la app no la escribe.
      expect(valueWriteTabs(campaign[1].body)).toEqual([caso.tab, caso.tab, caso.tab]);
      // Las reglas viajan por gid: el de la pestaña resuelta, no el de implantes.
      const ranges = (campaign[2].body as { requests: Array<Record<string, any>> }).requests.map(
        (request) =>
          (request.updateCells?.range ?? request.setDataValidation?.range).sheetId as number,
      );
      expect(new Set(ranges)).toEqual(new Set([caso.gid]));
    });
  }

  it("la ingesta `LEADS` sigue igual y guarda el SLUG de la sede", async () => {
    const sa = await makeSaJson();
    const tabs = allCampaignTabs();
    const { calls } = fakeSheets(tabs);

    await kpDentalAdapter.persistLead({ ...lead, slug: "av-asturias" }, env(sa));

    // La ingesta escribe con `values` y rango explícito desde A (sin append).
    const writes = calls.filter((call) => call.kind === "values-put");
    expect(writes).toHaveLength(1);
    expect(writes[0].tab).toBe(kpIngestaTab());
    expect(writes[0].range).toBe(`A2:${toColLetters(LIVE_INGESTA_HEADER.length)}2`);
    const row = (writes[0].body as { values: string[][] }).values[0];
    expect(row[LIVE_INGESTA_HEADER.indexOf("SLUG")]).toBe("av-asturias");
    expect(row[LIVE_INGESTA_HEADER.indexOf("ID")]).toMatch(/^kp-[0-9a-f]{16}$/);
    expect(row[LIVE_INGESTA_HEADER.indexOf("FECHA ENTRADA")]).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    // `CAMPAÑA`: el id que no está verificado se muestra crudo, nunca vacío.
    expect(row[LIVE_INGESTA_HEADER.indexOf("CAMPAÑA")]).toBe("implantes-madrid");
    expect(calls.filter((call) => call.kind === "values-append")).toHaveLength(0);
    // La fila de campaña de la sede también quedó escrita.
    expect(tabs[KP_SHEET_TAB_AVASTURIAS].rows).toHaveLength(1);
    expect(tabs[KP_DENTAL_TAB].rows).toHaveLength(0);
  });

  it("`CAMPAÑA` lleva el nombre legible del id verificado, con la fila del ancho vivo", async () => {
    const sa = await makeSaJson();
    const tabs = allCampaignTabs();
    const { calls } = fakeSheets(tabs);

    await kpDentalAdapter.persistLead(
      { ...lead, utms: { ...lead.utms, utm_campaign: KNOWN_CAMPAIGN_ID } },
      env(sa),
    );

    const writes = calls.filter((call) => call.kind === "values-put");
    expect(writes).toHaveLength(1);
    expect(writes[0].tab).toBe(kpIngestaTab());
    const row = (writes[0].body as { values: string[][] }).values[0];
    expect(row).toHaveLength(LIVE_INGESTA_HEADER.length);
    // El id crudo se conserva en su columna y el nombre legible va al final.
    expect(row[LIVE_INGESTA_HEADER.indexOf("UTM_CAMPAIGN")]).toBe(KNOWN_CAMPAIGN_ID);
    expect(row[LIVE_INGESTA_HEADER.indexOf("CAMPAÑA")]).toBe(KNOWN_CAMPAIGN_LABEL);
    // Las dos columnas del dueño que la hoja pinta siguen vacías.
    expect(row[LIVE_INGESTA_HEADER.indexOf("HORARIO PARA LLAMAR / MOTIVO DE CONSULTA")]).toBe("");
    expect(row[LIVE_INGESTA_HEADER.indexOf("NOMBRE Y EDAD DEL NIÑO")]).toBe("");
  });

  it("una variable de pestaña NO cambia el destino: manda el código", async () => {
    const sa = await makeSaJson();
    const tabs = allCampaignTabs();
    const { calls } = fakeSheets(tabs);

    await kpDentalAdapter.persistLead(
      { ...lead, slug: "moratalaz" },
      env(sa, { SHEET_TAB_KP_MORATALAZ: KP_DENTAL_TAB }),
    );

    expect(tabs[KP_SHEET_TAB_MORATALAZ].rows).toHaveLength(1);
    expect(tabs[KP_DENTAL_TAB].rows).toHaveLength(0);
    expect(campaignRequests(calls)[0].tab).toBe(KP_SHEET_TAB_MORATALAZ);
  });
});

/* -------------------------------------------------------------------------- *
 * S5 · una pestaña que no existe falla; nunca escribe en otra.
 * ------------------------------------------------------------------------ */

describe("S5 · pestaña inexistente", () => {
  it("falla con tab_not_found y no escribe ni en la hermana ni en LEADS", async () => {
    const sa = await makeSaJson();
    // El archivo tiene las otras dos pestañas de campaña, pero no la de Av. Asturias.
    const tabs = allCampaignTabs();
    delete tabs[KP_SHEET_TAB_AVASTURIAS];
    const { calls } = fakeSheets(tabs);

    await expect(
      kpDentalAdapter.persistLead({ ...lead, slug: "av-asturias" }, env(sa)),
    ).rejects.toThrow("sheets_read_failed:tab_not_found");

    expect(calls.filter((call) => call.kind !== "token" && call.kind !== "grid")).toHaveLength(0);
    expect(tabs[KP_SHEET_TAB_MORATALAZ].rows).toHaveLength(0);
    expect(tabs[KP_DENTAL_TAB].rows).toHaveLength(0);
    expect(tabs[kpIngestaTab()].rows).toHaveLength(0);
  });

  it("una pestaña inexistente falla y no cae en LEADS_IMPLANTES", async () => {
    const sa = await makeSaJson();
    // La hoja real no tiene la pestaña de la sede (nombre cambiado a mano).
    const tabs = allCampaignTabs();
    delete tabs[KP_SHEET_TAB_MORATALAZ];
    const { calls } = fakeSheets(tabs);

    await expect(
      kpDentalAdapter.persistLead({ ...lead, slug: "moratalaz" }, env(sa, {})),
    ).rejects.toThrow("sheets_read_failed:tab_not_found");

    expect(calls.filter((call) => call.kind !== "token" && call.kind !== "grid")).toHaveLength(0);
    // Ni la pestaña de la sede (no existe) ni LEADS_IMPLANTES reciben nada.
    expect(tabs[KP_DENTAL_TAB].rows).toHaveLength(0);
  });
});
