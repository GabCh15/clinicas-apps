/**
 * Laheradental · flujo de leads (`/impl`) y despliegue
 * (odd/tasks/lahera-dental.md: S2, S4, T6, T7).
 *
 * Las reglas que fijan estas pruebas:
 * - `/impl` de Laheradental es el formulario compartido de UN paso (nombre,
 *   teléfono, email opcional y consentimiento), así que NO exige `horario` —
 *   igual que `isTouronImplantes`. Un horario inventado se sigue rechazando.
 * - La hoja de la clínica ya tiene ID y una única pestaña de trabajo, `LEADS`,
 *   con la fila 1 viva de 34 columnas. Cada lead deja UNA fila, escrita por
 *   NOMBRE contra esa fila 1 (nunca por posición): lo que la app aporta son las
 *   17 columnas de identidad, servicio, campaña, detalle, enlace y atribución;
 *   el resto (intentos, cita, recordatorios, resultados, presupuestos, notas) es
 *   de la clínica y se escribe vacío.
 * - Sin fila 1 que declare una columna de la app, el alta se NIEGA en voz alta
 *   (`sheets_header_mismatch`): nunca una fila a medias con un dato perdido.
 * - Sin ID de hoja tampoco hay destino: el guardarraíl lanza un error que nombra
 *   lo que falta antes de tocar la red, ni siquiera con el stub `SHEETS_MOCK`.
 * - Presupuesto: una lectura de la fila 1 y un append por lead (máximo 3
 *   peticiones a Sheets, ninguna lectura por encima de 2.000 filas).
 * - El despliegue de la clínica está cableado en su matriz de CI, en su script
 *   de desarrollo y en la consola de operación del VPS.
 *
 * El fetch está simulado: ninguna prueba toca una hoja real.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parse as parseYaml } from "yaml";
import { validateLead } from "../functions/api/_lib/validate";
import { handleLeadRequest } from "../functions/api/lead";
import { campaignLabel } from "../functions/api/_lib/campanas";
import {
  LAHERA_DENTAL_OWNED_COLUMNS,
  LAHERA_DENTAL_SHEET_ID,
  LAHERA_DENTAL_SHEET_HEADER,
  persistLaheraDentalLead,
  laheraDentalAdapter,
  laheraDentalSheetId,
  resetLaheraDentalFetch,
  setLaheraDentalFetch,
  SHEET_TAB_LAHERA_DENTAL,
} from "../functions/api/adapters/lahera-dental";
import { ADAPTERS } from "../functions/api/adapters/registry";
import type { LeadRow } from "../functions/api/adapters/base";
import { toColLetters, type FetchLike } from "../functions/api/adapters/sheets";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

const CLINIC = "lahera-dental";
const CLINIC_PAGE = "src/clinics/lahera-dental/implantes.astro";

/** ID de hoja de mentira: SÓLO para las pruebas. Nunca entra en el código. */
const TEST_SHEET_ID = "hoja-de-pruebas-lahera";

/** Id de campaña verificado en este repositorio (`campaigns/planes/…`). */
const KNOWN_CAMPAIGN_ID = "120250361176390097";
const KNOWN_CAMPAIGN_LABEL = campaignLabel(KNOWN_CAMPAIGN_ID);

const FECHA = "2026-11-06T10:20:30.400Z";

const LEAD: LeadRow = {
  nombre: "Ana Pérez",
  telefono: "+34619181532",
  email: "ana@example.com",
  consent: true,
  clinic: CLINIC,
  slug: "impl",
  utms: {
    utm_source: "meta",
    utm_medium: "cpc",
    utm_campaign: KNOWN_CAMPAIGN_ID,
    utm_content: "creatividad-1",
    utm_term: "implantes-carlet",
  },
};

/* -------------------------------------------------------------------------- *
 * Hoja en memoria: token, `values` GET/PUT y append.
 * ------------------------------------------------------------------------ */

interface FakeTab {
  header: string[];
  rows: string[][];
}

interface SheetCall {
  kind: "token" | "values-get" | "values-put" | "values-append" | "grid-get";
  sheetId?: string;
  tab?: string;
  range?: string;
  body?: unknown;
  url: string;
}

interface FakeOptions {
  /** Fuerza el rechazo del PUT anclado, para probar el respaldo. */
  fallarPutAnclado?: boolean;
}

function fakeSheets(tabs: Record<string, FakeTab>, options: FakeOptions = {}) {
  const calls: SheetCall[] = [];

  const resolveTab = (name: string): FakeTab | undefined => {
    const key = Object.keys(tabs).find((title) => title.toLowerCase() === name.toLowerCase());
    return key ? tabs[key] : undefined;
  };

  const writeCells = (sheet: FakeTab, sheetRow: number, values: string[], startColumn = 0) => {
    if (sheetRow === 1) {
      sheet.header = [...values];
      return;
    }
    while (sheet.rows.length < sheetRow - 1) sheet.rows.push([]);
    const row = sheet.rows[sheetRow - 2];
    values.forEach((value, index) => {
      row[startColumn + index] = value;
    });
  };

  const fetchFn: FetchLike = async (url, init) => {
    const method = init?.method ?? "GET";
    if (url === "https://oauth2.googleapis.com/token") {
      calls.push({ kind: "token", url });
      return Response.json({ access_token: "tok-test", expires_in: 3600 });
    }

    const decoded = decodeURIComponent(url);
    const sheetId = /\/spreadsheets\/([^/]+)\//.exec(decoded)?.[1];
    // Lectura del grid (`spreadsheets.get?includeGridData`): cabecera + filas en
    // UNA petición, que es como el adaptador calcula dónde escribir.
    const gridRange = /[?&]ranges=([^&]+)/.exec(decoded)?.[1];
    if (decoded.includes("includeGridData") && gridRange) {
      const raw = decodeURIComponent(gridRange);
      const tab = raw.split("!")[0].replace(/^'|'$/g, "");
      calls.push({ kind: "grid-get", sheetId, tab, range: raw.split("!")[1] ?? "", url: decoded });
      const sheet = resolveTab(tab);
      if (!sheet) return new Response("tab_not_found", { status: 404 });
      const rowData = [sheet.header, ...sheet.rows].map((cells) => ({
        values: cells.map((cell) => ({ userEnteredValue: { stringValue: cell } })),
      }));
      return Response.json({
        sheets: [{ properties: { title: tab }, data: [{ rowData }] }],
      });
    }
    const afterValues = decoded.includes("/values/")
      ? decoded.slice(decoded.indexOf("/values/") + "/values/".length)
      : "";
    if (!afterValues) return new Response("unsupported", { status: 400 });

    if (afterValues.includes(":append")) {
      const raw = afterValues.slice(0, afterValues.indexOf(":append"));
      const tab = raw.split("!")[0].replace(/^'|'$/g, "");
      const body = JSON.parse(String(init?.body)) as { values: string[][] };
      calls.push({ kind: "values-append", sheetId, tab, body, url: decoded });
      const sheet = resolveTab(tab);
      if (!sheet) return new Response("Unable to parse range", { status: 400 });
      writeCells(sheet, sheet.header.length > 0 ? sheet.rows.length + 2 : 1, body.values[0]);
      return Response.json({ updates: { updatedRange: `'${tab}'!A2` } });
    }

    const raw = afterValues.split("?")[0];
    const tab = raw.split("!")[0].replace(/^'|'$/g, "");
    const range = raw.split("!")[1] ?? "";
    const sheet = resolveTab(tab);

    if (method === "PUT") {
      const body = JSON.parse(String(init?.body)) as { values: string[][] };
      calls.push({ kind: "values-put", sheetId, tab, range, body, url: decoded });
      if (options.fallarPutAnclado && /^A\d+:/.test(range)) {
        return new Response("boom", { status: 500 });
      }
      if (!sheet) return new Response("Unable to parse range", { status: 400 });
      const start = /^([A-Z]+)(\d+)/.exec(range);
      const first = Number(start?.[2] ?? "1");
      const startColumn = sheet.header.findIndex((_, index) => toColLetters(index + 1) === start?.[1]);
      body.values.forEach((values, offset) => writeCells(sheet, first + offset, values, Math.max(startColumn, 0)));
      return Response.json({});
    }

    calls.push({ kind: "values-get", sheetId, tab, range, url: decoded });
    if (!sheet) return new Response("Unable to parse range", { status: 400 });
    const column = /^([A-Z]+):\1$/.exec(range)?.[1];
    if (column) {
      const index = sheet.header.findIndex((_, i) => toColLetters(i + 1) === column);
      return Response.json({ values: [sheet.header, ...sheet.rows].map((row) => [row[index] ?? ""]) });
    }
    return Response.json({ values: sheet.header.length > 0 ? [sheet.header] : [] });
  };

  setLaheraDentalFetch(fetchFn);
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

afterEach(() => {
  resetLaheraDentalFetch();
  vi.useRealTimers();
});

/* -------------------------------------------------------------------------- *
 * S2 · `/impl` guarda el lead sin horario.
 * ------------------------------------------------------------------------ */

describe("lahera-dental · /impl no exige horario (S2)", () => {
  it("acepta el alta del formulario de un paso (sin horario)", () => {
    const alta = validateLead({
      clinic: CLINIC,
      slug: "impl",
      nombre: "Ana Pérez",
      telefono: "+34619181532",
      email: "ana@example.com",
      consent: true,
    });
    expect(alta.ok).toBe(true);
    if (!alta.ok) return;
    expect(alta.row.horario).toBeUndefined();
    expect(alta.row.clinic).toBe(CLINIC);
    expect(alta.row.slug).toBe("impl");
  });

  it("sigue rechazando un horario inventado si llegara", () => {
    const alta = validateLead({
      clinic: CLINIC,
      slug: "impl",
      nombre: "Ana Pérez",
      telefono: "+34619181532",
      consent: true,
      horario: "madrugada",
    });
    expect(alta.ok).toBe(false);
    if (alta.ok) return;
    expect(alta.error).toBe("invalid_horario");
  });

  it("sigue aceptando un horario válido sin tocar el resto de la fila", () => {
    const alta = validateLead({
      clinic: CLINIC,
      slug: "impl",
      nombre: "Ana Pérez",
      telefono: "+34619181532",
      consent: true,
      horario: "tarde",
    });
    expect(alta.ok).toBe(true);
    if (!alta.ok) return;
    expect(alta.row.horario).toBe("tarde");
  });

  it("PRESERVE: la exención es de esta clínica; fades sigue exigiendo horario", () => {
    const alta = validateLead({
      clinic: "fades",
      nombre: "Ana Pérez",
      telefono: "+34600111222",
      consent: true,
    });
    expect(alta.ok).toBe(false);
    if (alta.ok) return;
    expect(alta.error).toBe("invalid_horario");
  });
});

/* -------------------------------------------------------------------------- *
 * T6 · Adaptador: una fila por lead en `LEADS`, mapeada por NOMBRE.
 * ------------------------------------------------------------------------ */

/**
 * Fila 1 VIVA de la pestaña `LEADS` de la clínica, medida en vivo: 34 columnas.
 * Se fija aquí como verdad de referencia (no se deriva del código) para que un
 * rótulo mal tecleado en la constante del adaptador rompa la prueba.
 */
const LIVE_HEADER = [
  "FECHA",
  "NOMBRE",
  "TELEFONO",
  "EMAIL",
  "ORIGEN",
  "CAMPAÑA",
  "DETALLE",
  "ENVIO WHATSAPP",
  "MOTIVO DE CONSULTA",
  "INTENTO DE CONTACTO #1",
  "INTENTO DE CONTACTO #2",
  "INTENTO DE CONTACTO #3",
  "INTENTO DE CONTACTO #4",
  "FECHA CITA",
  "¿AGENDADO?",
  "RECORDATORIO 24H",
  "¿ACUDIÓ?",
  "¿COMPRÓ?",
  "¿COMPRÓ MÁS?",
  "FORMA DE PAGO",
  "OBSERVACIONES",
  "PRESUPUESTO (€)",
  "ACEPTADO (€)",
  "FACTURACIÓN (€)",
  "ESTADO",
  "ANOTACIONES",
  "",
  "ID",
  "SLUG",
  "UTM_SOURCE",
  "UTM_MEDIUM",
  "UTM_CAMPAIGN",
  "UTM_CONTENT",
  "UTM_TERM",
];

/** Columnas que son de la clínica: la app no las escribe nunca. */
const CLINIC_OWNED_COLUMNS = LIVE_HEADER.filter(
  (name) => !LAHERA_DENTAL_OWNED_COLUMNS.includes(name),
);

/** Un tab de la hoja con su fila 1 viva ya puesta (la app no la crea). */
function liveLaheraSheet(header: string[] = LIVE_HEADER) {
  return fakeSheets({ [SHEET_TAB_LAHERA_DENTAL]: { header: [...header], rows: [] } });
}

/** La misma hoja con filas de datos ya puestas (leads previos, totales…). */
function laheraSheetWithRows(rows: string[][], header: string[] = LIVE_HEADER, options: FakeOptions = {}) {
  return fakeSheets(
    { [SHEET_TAB_LAHERA_DENTAL]: { header: [...header], rows: rows.map((row) => [...row]) } },
    options,
  );
}

/** Fila del ancho de la cabecera con un valor bajo el nombre indicado. */
function rowWith(header: string[], cells: Record<string, string>): string[] {
  const row = header.map(() => "");
  for (const [name, value] of Object.entries(cells)) row[header.indexOf(name)] = value;
  return row;
}

/**
 * Fila de alta escrita: el ÚNICO PUT anclado que empieza en la columna A.
 * `values:append` ya no se usa: no ancla en A y escribía la fila corrida.
 */
function writtenRow(calls: SheetCall[]): string[] {
  const writes = calls.filter((call) => call.kind === "values-put" && /^A\d+:/.test(String(call.range ?? "")));
  expect(writes).toHaveLength(1);
  return (writes[0].body as { values: string[][] }).values[0];
}

/** Filas de alta escritas (ancladas en A), para contar altas. */
function rowWrites(calls: SheetCall[]): SheetCall[] {
  return calls.filter((call) => call.kind === "values-put" && /^A\d+:/.test(String(call.range ?? "")));
}

/** Valores de una fila cruda indexados por el nombre de su columna viva. */
function cellsByColumn(header: string[], row: string[]): Record<string, string> {
  return Object.fromEntries(header.map((name, i) => [name, row[i] ?? ""]));
}

describe("lahera-dental · adaptador de leads (T6, S4)", () => {
  it.each([
    ["pago-unico", undefined, "Vivo en Carlet", "/gracias?lead_ok=1"],
    ["mensualidades", "150-400", "Puedo acercarme", "/gracias?lead_ok=1"],
    ["mensualidades", "mas-400", "Vivo en Carlet", "/gracias?lead_ok=1"],
    ["mensualidades", "menos-150", "Vivo en Carlet", "/gracias-financiacion?lead_ok=1"],
    ["ahora-no", undefined, "Puedo acercarme", "/gracias-financiacion?lead_ok=1"],
    [undefined, undefined, "Vivo en Carlet", "/gracias-financiacion?lead_ok=1"],
    ["pago-unico", undefined, "No puedo acercarme", "/gracias-financiacion?lead_ok=1"],
    ["mensualidades", "150-400", "No puedo acercarme", "/gracias-financiacion?lead_ok=1"],
    ["mensualidades", "mas-400", "No puedo acercarme", "/gracias-financiacion?lead_ok=1"],
  ])("redirige según la forma de pago %s, la cuota %s y Carlet: %s", async (payment, installment, location, redirect) => {
    const result = await handleLeadRequest({
      ...LEAD,
      step: 2,
      lead_id: "ld-q-12345678-1234-1234-1234-123456789abc",
      situacion: `${payment ? "Quiere recuperar sus dientes" : "Prefiere quedarse aquí"} · Carlet: ${location}`,
      forma_pago: payment,
      nomina: payment === "mensualidades" ? "no" : undefined,
      cuota_mensual: installment,
    }, { SHEETS_MOCK: "1" }, laheraDentalAdapter);
    expect(result).toEqual({
      status: 200,
      json: { ok: true, redirect, lead_id: "ld-q-12345678-1234-1234-1234-123456789abc" },
    });
  });

  it("guarda el contacto y completa la misma fila al responder, conservando el trabajo de la clínica", async () => {
    const header = [...LIVE_HEADER].reverse();
    const fake = liveLaheraSheet(header);
    const env = { GOOGLE_SA_JSON: await makeSaJson() };
    const first = await handleLeadRequest({ ...LEAD, step: 1 }, env, laheraDentalAdapter);
    expect(first.status).toBe(200);
    expect(first.json).not.toHaveProperty("redirect");
    const leadId = first.json.lead_id as string;
    expect(leadId).toMatch(/^ld-q-/);
    const [row] = fake.tabs[SHEET_TAB_LAHERA_DENTAL].rows;
    row[header.indexOf("OBSERVACIONES")] = "Ya llamada";
    const incomplete = await handleLeadRequest({
      ...LEAD, step: 2, lead_id: leadId, forma_pago: "mensualidades",
    }, env, laheraDentalAdapter);
    expect(incomplete.status).toBe(400);

    const second = {
      ...LEAD,
      step: 2,
      lead_id: leadId,
      situacion: "Quiere recuperar sus dientes · Carlet: Puedo acercarme",
      forma_pago: "mensualidades",
      nomina: "si",
      cuota_mensual: "150-400",
    };
    const result = await handleLeadRequest(second, env, laheraDentalAdapter);
    expect(result.json).toEqual({ ok: true, redirect: "/gracias?lead_ok=1", lead_id: leadId });
    // Reenviar después de perder la respuesta de red no crea otra fila.
    await handleLeadRequest(second, env, laheraDentalAdapter);
    expect(rowWrites(fake.calls)).toHaveLength(1);
    expect(fake.calls.filter((call) => call.kind === "values-append")).toHaveLength(0);
    expect(fake.tabs[SHEET_TAB_LAHERA_DENTAL].rows).toHaveLength(1);
    const cells = cellsByColumn(header, row);
    expect(cells["DETALLE"]).toContain("Forma de pago: Mensualidades");
    expect(cells["DETALLE"]).toContain("Carlet: Puedo acercarme");
    expect(cells["DETALLE"]).toContain("Nómina: sí");
    expect(cells["DETALLE"]).toContain("150-400 €/mes");
    expect(cells["OBSERVACIONES"]).toBe("Ya llamada");
    expect(cells["ID"]).toBe(leadId);
  });

  it("lleva el ID de la hoja entregada y sigue negándose en voz alta sin ID", async () => {
    expect(LAHERA_DENTAL_SHEET_ID).toBe("1uVF-k7fEGRcvWmUTMK9o6HusdmPIPn61Sntg7wEop-o");
    expect(laheraDentalSheetId()).toBe(LAHERA_DENTAL_SHEET_ID);

    // Guardarraíl intacto: sin ID no hay destino y el mensaje nombra lo que
    // falta, porque lo lee quien tiene que entregar la hoja.
    expect(() => laheraDentalSheetId("   ")).toThrow(/LAHERA_DENTAL_SHEET_ID/);
    expect(() => laheraDentalSheetId("   ")).toThrow(/hoja/i);
    const fake = fakeSheets({});
    await expect(
      persistLaheraDentalLead(LEAD, { GOOGLE_SA_JSON: await makeSaJson() }, "  "),
    ).rejects.toThrow(/LAHERA_DENTAL_SHEET_ID/);
    // Ni una llamada: no se escribe a medias ni se descarta el lead en silencio.
    expect(fake.calls).toEqual([]);
  });

  it("SHEETS_MOCK=1 no toca Google (stub local)", async () => {
    const fake = liveLaheraSheet();
    await laheraDentalAdapter.persistLead(LEAD, {
      SHEETS_MOCK: "1",
      GOOGLE_SA_JSON: await makeSaJson(),
    });
    expect(fake.calls).toEqual([]);
  });

  it("el adaptador escribe en la hoja del ID entregado y en su pestaña LEADS", async () => {
    const fake = liveLaheraSheet();
    await laheraDentalAdapter.persistLead(LEAD, { GOOGLE_SA_JSON: await makeSaJson() });
    const writes = rowWrites(fake.calls);
    expect(writes).toHaveLength(1);
    expect(writes[0].sheetId).toBe(LAHERA_DENTAL_SHEET_ID);
    expect(writes[0].tab).toBe("LEADS");
    // La fila se ancla: rango explícito desde la columna A, calculado por la app.
    expect(writes[0].range).toMatch(/^A2:[A-Z]+2$/);
  });

  it("fija la fila 1 viva de 34 columnas de `LEADS` y separa lo que es de la app", () => {
    expect(SHEET_TAB_LAHERA_DENTAL).toBe("LEADS");
    expect(LAHERA_DENTAL_SHEET_HEADER).toEqual(LIVE_HEADER);
    expect(LAHERA_DENTAL_SHEET_HEADER).toHaveLength(34);
    // Cada columna que la app aporta existe en la fila 1 viva, y sólo esas: el
    // resto (20 columnas) es de la clínica y la app no la toca. La cabecera es
    // la estándar de la casa (BL y TF): ORIGEN, sin ENLACE WHATSAPP.
    for (const name of LAHERA_DENTAL_OWNED_COLUMNS) expect(LIVE_HEADER).toContain(name);
    expect(LAHERA_DENTAL_OWNED_COLUMNS).toHaveLength(14);
    expect(CLINIC_OWNED_COLUMNS).toHaveLength(20);
    expect(CLINIC_OWNED_COLUMNS).not.toContain("ENLACE WHATSAPP");
    expect(CLINIC_OWNED_COLUMNS).toContain("FECHA CITA");
  });

  it("mapea cada valor por NOMBRE contra la fila 1 viva, nunca por posición", async () => {
    vi.useFakeTimers({ now: new Date(FECHA) });
    // Fila 1 viva invertida + una columna más de la clínica al final: con una
    // escritura posicional cada valor caería bajo otro nombre.
    const shuffled = [...LIVE_HEADER].reverse().concat("NOTA DE LA CLÍNICA");
    const fake = liveLaheraSheet(shuffled);
    await persistLaheraDentalLead(LEAD, { GOOGLE_SA_JSON: await makeSaJson() }, TEST_SHEET_ID);

    const row = writtenRow(fake.calls);
    expect(row).toHaveLength(shuffled.length);
    const cells = cellsByColumn(shuffled, row);
    expect(cells["FECHA"]).toBe("06/11/2026 11:20");
    expect(cells["NOMBRE"]).toBe("Ana Pérez");
    expect(cells["TELEFONO"]).toBe("'+34 619 181 532");
    expect(cells["EMAIL"]).toBe("ana@example.com");
    expect(cells["ORIGEN"]).toBe("Implantes");
    expect(cells["CAMPAÑA"]).toBe(KNOWN_CAMPAIGN_LABEL);
    expect(cells["CAMPAÑA"]).not.toBe(cells["UTM_CAMPAIGN"]);
    expect(cells["ESTADO"]).toBe("");
    expect(cells["SLUG"]).toBe("impl");
    expect(cells["UTM_SOURCE"]).toBe("meta");
    expect(cells["UTM_MEDIUM"]).toBe("cpc");
    expect(cells["UTM_CAMPAIGN"]).toBe(KNOWN_CAMPAIGN_ID);
    expect(cells["UTM_CONTENT"]).toBe("creatividad-1");
    expect(cells["UTM_TERM"]).toBe("implantes-carlet");
    expect(cells["ID"]).toMatch(/^ld-[0-9a-f]{16}$/);
    // Una columna que la app no conoce se queda vacía: nunca desplaza nada.
    expect(cells["NOTA DE LA CLÍNICA"]).toBe("");
  });

  it("rellena los valores legibles del alta y deja vacía la hoja de la clínica", async () => {
    vi.useFakeTimers({ now: new Date(FECHA) });
    const fake = liveLaheraSheet();
    await persistLaheraDentalLead(LEAD, { GOOGLE_SA_JSON: await makeSaJson() }, TEST_SHEET_ID);

    const row = writtenRow(fake.calls);
    expect(row).toHaveLength(LIVE_HEADER.length);
    const cells = cellsByColumn(LIVE_HEADER, row);
    // La landing de `/impl` no pregunta motivo ni horario: las dos columnas
    // quedan vacías en vez de con un dato inventado.
    expect(cells["MOTIVO DE CONSULTA"]).toBe("");
    expect(cells["DETALLE"]).toBe("");
    // La cabecera nueva (la estándar de BL y TF) no tiene ENLACE WHATSAPP, y la
    // app tampoco escribe ESTADO: es de la clínica.
    expect(cells["ENLACE WHATSAPP"]).toBeUndefined();
    expect(cells["ESTADO"]).toBe("");
    expect(cells["ESTADO"]).toBe("");
    // La fila nueva no hereda formato: el teléfono viaja como texto (apóstrofo
    // de USER_ENTERED) para que no se lea como fórmula.
    expect(cells["TELEFONO"].startsWith("'")).toBe(true);
    expect(cells["TELEFONO"]).not.toMatch(/^=/);

    // Ninguna columna de la clínica se escribe: intentos, cita, recordatorios,
    // resultados, presupuestos, notas y actualización semanal llegan vacíos.
    for (const name of CLINIC_OWNED_COLUMNS) {
      expect(cells[name], `la app no escribe «${name}»`).toBe("");
    }
  });

  it("no pisa MOTIVO DE CONSULTA (es de la clínica) y el DETALLE es legible, nunca JSON", async () => {
    vi.useFakeTimers({ now: new Date(FECHA) });
    const fake = liveLaheraSheet();
    const lead: LeadRow = { ...LEAD, consulta: "Revisión de implante", horario: "tarde" };
    await persistLaheraDentalLead(lead, { GOOGLE_SA_JSON: await makeSaJson() }, TEST_SHEET_ID);

    const cells = cellsByColumn(LIVE_HEADER, writtenRow(fake.calls));
    // La landing no pregunta motivo y la columna es de la clínica: se deja como
    // esté, nunca se rellena con un dato que el paciente no dio.
    expect(cells["MOTIVO DE CONSULTA"]).toBe("");
    expect(cells["DETALLE"]).not.toContain("Revisión de implante");
    expect(cells["DETALLE"]).toBe("Horario: Tarde");
    expect(cells["DETALLE"]).not.toContain("{");
    expect(cells["DETALLE"]).not.toContain("Motivo");
  });

  it("escribe el resto si la fila 1 viva no declara una columna de la app", async () => {
    vi.useFakeTimers({ now: new Date(FECHA) });
    // Sin `DETALLE`: se guarda el paciente igual y se avisa por log. Abortar
    // dejaba al paciente sin alta cuando la clínica renombraba una columna.
    const header = LIVE_HEADER.filter((name) => name !== "DETALLE");
    const fake = liveLaheraSheet(header);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await persistLaheraDentalLead(LEAD, { GOOGLE_SA_JSON: await makeSaJson() }, TEST_SHEET_ID);

    expect(rowWrites(fake.calls)).toHaveLength(1);
    expect(fake.calls.filter((call) => call.kind === "values-append")).toHaveLength(0);
    expect(fake.tabs[SHEET_TAB_LAHERA_DENTAL].rows).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith(
      "lahera_dental_leads_columnas_faltantes",
      expect.stringContaining("DETALLE"),
    );
    warn.mockRestore();
  });

  it("escribe en la fila 2 y anclado en la columna A cuando la pestaña solo tiene cabecera", async () => {
    vi.useFakeTimers({ now: new Date(FECHA) });
    const fake = liveLaheraSheet();
    await persistLaheraDentalLead(LEAD, { GOOGLE_SA_JSON: await makeSaJson() }, TEST_SHEET_ID);

    const writes = rowWrites(fake.calls);
    expect(writes).toHaveLength(1);
    expect(writes[0].range).toBe("A2:AH2");
    // La fila cae bajo su nombre, no corrida: el ID existe en su columna.
    const cells = cellsByColumn(LIVE_HEADER, fake.tabs[SHEET_TAB_LAHERA_DENTAL].rows[0]);
    expect(cells["NOMBRE"]).toBe("Ana Pérez");
  });

  it("escribe debajo del último lead, no encima ni al fondo de la hoja", async () => {
    vi.useFakeTimers({ now: new Date(FECHA) });
    const previos = [
      rowWith(LIVE_HEADER, { NOMBRE: "Luis", TELEFONO: "600111111" }),
      rowWith(LIVE_HEADER, { NOMBRE: "Marta", TELEFONO: "600222222" }),
    ];
    const fake = laheraSheetWithRows(previos);
    await persistLaheraDentalLead(LEAD, { GOOGLE_SA_JSON: await makeSaJson() }, TEST_SHEET_ID);

    expect(rowWrites(fake.calls)[0].range).toBe("A4:AH4");
    expect(fake.tabs[SHEET_TAB_LAHERA_DENTAL].rows).toHaveLength(3);
    expect(fake.tabs[SHEET_TAB_LAHERA_DENTAL].rows[0][LIVE_HEADER.indexOf("NOMBRE")]).toBe("Luis");
  });

  it("una fila de totales sin NOMBRE no empuja el alta al fondo", async () => {
    vi.useFakeTimers({ now: new Date(FECHA) });
    // Fila heredada de la plantilla: hay algo, pero no es un lead.
    const fake = laheraSheetWithRows([rowWith(LIVE_HEADER, { ["PRESUPUESTO (€)"]: "1234" })]);
    await persistLaheraDentalLead(LEAD, { GOOGLE_SA_JSON: await makeSaJson() }, TEST_SHEET_ID);

    expect(rowWrites(fake.calls)[0].range).toBe("A2:AH2");
  });

  it("si la escritura anclada falla, avisa y usa el append como respaldo", async () => {
    const fake = laheraSheetWithRows([], LIVE_HEADER, { fallarPutAnclado: true });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await persistLaheraDentalLead(LEAD, { GOOGLE_SA_JSON: await makeSaJson() }, TEST_SHEET_ID);

    // El alta no se pierde: el paciente entra igual y queda el aviso.
    const appends = fake.calls.filter((call) => call.kind === "values-append");
    expect(appends).toHaveLength(1);
    expect(fake.tabs[SHEET_TAB_LAHERA_DENTAL].rows).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith(
      "lahera_dental_leads_append_respaldo",
      expect.stringContaining("A2:AH2"),
    );
    warn.mockRestore();
  });

  it("gasta una lectura de la pestaña y una escritura anclada: ni una petición de más", async () => {
    vi.useFakeTimers({ now: new Date(FECHA) });
    const fake = liveLaheraSheet();
    await persistLaheraDentalLead(LEAD, { GOOGLE_SA_JSON: await makeSaJson() }, TEST_SHEET_ID);

    const sheetsCalls = fake.calls.filter((call) => call.kind !== "token");
    expect(sheetsCalls.length).toBeLessThanOrEqual(3);

    // UNA sola lectura: cabecera viva y filas en la misma petición, acotada al
    // ancho declarado y al tope de 2.000 filas del estándar.
    const reads = sheetsCalls.filter((call) => call.kind === "grid-get");
    expect(reads).toHaveLength(1);
    expect(reads[0].range).toBe("A1:AH2000");
    expect(sheetsCalls.filter((call) => call.kind === "values-get")).toHaveLength(0);

    // Y UNA escritura, anclada en la columna A de la fila calculada.
    const writes = rowWrites(sheetsCalls);
    expect(writes).toHaveLength(1);
    expect(writes[0].tab).toBe("LEADS");
    expect(writes[0].sheetId).toBe(TEST_SHEET_ID);
    expect(writes[0].range).toMatch(/^A2:[A-Z]+2$/);
    // Nada de `values:append`: no ancla en A y escribía la fila corrida.
    expect(sheetsCalls.filter((call) => call.kind === "values-append")).toHaveLength(0);
  });

  it("está registrado: ADAPTERS resuelve su propio adaptador (paridad)", () => {
    expect(ADAPTERS[CLINIC]).toBe(laheraDentalAdapter);
    // La landing de `/impl` atribuye el lead a esta clínica y a este slug.
    expect(read(CLINIC_PAGE)).toContain(`const clinic = "${CLINIC}"`);
    expect(read(CLINIC_PAGE)).toContain('const slug = "impl"');
  });
});

/* -------------------------------------------------------------------------- *
 * T7 · Despliegue: lista del VPS, script de desarrollo y consola del VPS.
 * ------------------------------------------------------------------------ */

interface WorkflowDoc {
  jobs?: Record<string, { strategy?: { matrix?: { clinic?: string[] } } }>;
  on?: { workflow_dispatch?: { inputs?: { tarea?: { options?: string[] } } } };
}

describe("lahera-dental · despliegue cableado (T7, S4)", () => {
  it("el despliegue al VPS la publica junto al resto (Pages ya no se publica desde CI)", () => {
    // Hasta la migración al VPS esto miraba la matriz de Pages de ci.yml. Esa
    // matriz ya no existe: la lista que publica de verdad es la del script.
    const deploy = read("scripts/deploy-vps.sh");
    const lista = /^CLINICS=\(([^)]*)\)$/m.exec(deploy);
    expect(lista, "falta la lista CLINICS en scripts/deploy-vps.sh").not.toBeNull();
    expect(lista![1].split(/\s+/)).toEqual([
      "goi",
      "sanchez-arranz",
      "dentalara",
      "doctor-touron",
      "fades",
      "barbara-lizaur",
      "trinidad-fonolla",
      "kp-dental",
      CLINIC,
    ]);
  });

  it("tiene script de desarrollo propio, como el resto de clínicas", () => {
    const pkg = JSON.parse(read("package.json")) as { scripts: Record<string, string> };
    expect(pkg.scripts[`dev:${CLINIC}`]).toBe(`cross-env CLINIC=${CLINIC} astro dev`);
  });

  it("la consola del VPS tiene su tarea de alta, cerrada e idempotente", () => {
    const doc = parseYaml(read(".github/workflows/ops.yml")) as WorkflowDoc;
    const options = doc.on?.workflow_dispatch?.inputs?.tarea?.options ?? [];
    expect(options).toContain("lahera-dental-service");

    const ops = read(".github/workflows/ops.yml");
    const start = ops.search(/^\s*lahera-dental-service\)$/m);
    expect(start, "falta la rama lahera-dental-service en ops.yml").toBeGreaterThanOrEqual(0);
    const branch = ops.slice(start, ops.indexOf(";;", start));
    // La rama es un despachador: el cuerpo del alta vive en el script que se
    // envía al VPS por stdin (ops.yml ya roza el límite de GitHub).
    expect(branch).toContain("scripts/ops/lahera-service.sh");
    expect(branch).toMatch(/\$SSH 'bash -s' < scripts\/ops\/lahera-service\.sh/);

    // El cuerpo real se comprueba en el script, no en una copia del workflow.
    const script = read("scripts/ops/lahera-service.sh");
    // Carpeta, entorno, unidad y bloque de Caddy: lo mismo que las demás.
    expect(script).toContain("/srv/clinicas/lahera-dental");
    expect(script).toContain("/etc/clinicas/lahera-dental.env");
    expect(script).toContain("/etc/systemd/system/clinica-lahera-dental.service");
    expect(script).toContain("agregar PORT 3009");
    expect(script).toContain("agregar CLINIC lahera-dental");
    expect(script).toContain("EnvironmentFile=$ENVFILE");
    expect(script).toContain("ExecStart=/usr/bin/node $D/dist/server/entry.mjs");
    expect(script).toContain("lahera-dental.publiparadentistas.com");
    expect(script).toContain("reverse_proxy 127.0.0.1:3009");
    // Idempotente: lo que ya existe no se reescribe.
    expect(script).toContain("ya estaba");
    expect(script).toContain("ya existe: no se reescribe");
    // Nunca imprime valores de secretos ni los recibe por argumento.
    expect(script).not.toMatch(/secrets\./);
    expect(script).not.toMatch(/echo[^\n]*\$(?:\{)?(?:GOOGLE_SA_JSON|BREVO)/);
  });
});
