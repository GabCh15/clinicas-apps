/**
 * Doctor Tourón: UNA sola pestaña de leads para escribir, `LEADS`.
 *
 * Antes cada alta se repartía entre la pestaña de campaña (`LEADS_IMPLANTES`,
 * cabecera de la clínica con `MÓVIL` y `HORARIO PARA LLAMAR / MOTIVO DE
 * CONSULTA`) y una consolidada técnica de 11 columnas. Esa época se cerró: la
 * `LEADS` de la hoja es la única que recibe filas y `LEADS_IMPLANTES` queda
 * congelada como histórico (no se le escribe ni se le lee).
 *
 * Decisiones que fijan estas pruebas:
 * - El destino es `LEADS` y sólo `LEADS` (S1); ninguna petición toca
 *   `LEADS_IMPLANTES` (S3).
 * - Cada valor cae bajo el NOMBRE de su columna en la fila 1 viva, así que el
 *   orden real de la pestaña (bloque técnico primero) no desparrama la fila (S2).
 * - El horario, que antes vivía en la columna de la clínica, viaja en `DETALLE`
 *   con el resto de lo que no tiene columna propia en el estándar.
 * - Las columnas de la clínica no se escriben: quedan vacías (S4).
 *
 * El fetch está simulado: ninguna prueba toca una hoja real.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { validateLead } from "../functions/api/_lib/validate";
import {
  DOCTOR_TOURON_FROZEN_TAB,
  DOCTOR_TOURON_LEADS_OWNED_COLUMNS,
  DOCTOR_TOURON_SHEET_HEADER,
  SHEET_TAB_DOCTOR_TOURON,
  doctorTouronAdapter,
  doctorTouronCells,
  resetDoctorTouronFetch,
  resolveDoctorTouronCampaign,
  setDoctorTouronFetch,
} from "../functions/api/adapters/doctor-touron";
import {
  ensureHeaderAndAppend,
  findLastContentRow,
  resetSheetsFetch,
  type FetchLike,
} from "../functions/api/adapters/sheets";
import type { Env, LeadRow } from "../functions/api/adapters/base";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

const SHEET_ID = "1IRZj-LwTvS5AFjEdJKo92d1biE69gysuatbtMjmrutE";
/** La ÚNICA pestaña de leads que recibe filas. */
const INGESTA_TAB = "LEADS";
/** Instante fijo de entrada. */
const FECHA = "2026-12-08T21:40:12.345Z";
/** Campaña de Doctor Tourón verificada en Meta (catálogo de `_lib/campanas`). */
const CAMPANA_ID = "52564107031594";
const CAMPANA_LABEL = "DT | JORNADA IMPLANTES | CP - Landing | OCT2026 | CBO 20";

/**
 * Fila 1 VIVA de `LEADS`, medida en la hoja el 2026-12-08 (30 columnas, A..AD).
 *
 * NO es el orden de la tabla del estándar: el dueño puso primero el bloque
 * técnico. Por eso la escritura se alinea por NOMBRE y esta prueba fija el
 * texto y el orden reales, no los que el documento supone. Faltan, respecto de
 * las 34 del estándar, cuatro columnas de la CLÍNICA (`FACTURACIÓN (€)`,
 * `ESTADO`, `ANOTACIONES` y la vacía reservada): la app no las escribe ni las
 * espera.
 */
const LEADS_HEADER = [
  "ID",
  "SLUG",
  "UTM_SOURCE",
  "UTM_MEDIUM",
  "UTM_CAMPAIGN",
  "UTM_CONTENT",
  "UTM_TERM",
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
];

/** Índice de una columna por NOMBRE: las pruebas nunca usan posiciones fijas. */
const colIndex = (name: string) => LEADS_HEADER.indexOf(name);

/**
 * Columnas de la CLÍNICA (S4): la app no las escribe. `MOTIVO DE CONSULTA`
 * entra aquí a propósito: el horario ya no vive ahí.
 */
const CLINIC_COLUMNS = [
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
];

const LEAD: LeadRow = {
  nombre: "Ana Pérez",
  telefono: "+34600111222",
  email: "ana@example.com",
  horario: "manana",
  slug: "impl",
  consent: true,
  clinic: "doctor-touron",
  utms: { utm_source: "meta", utm_campaign: CAMPANA_ID },
};

/* -------------------------------------------------------------------------- *
 * Hoja en memoria: token, grid (lectura de la fila 1 viva + filas), `values`
 * GET/PUT, metadatos de `sheetId` y la nota de `DETALLE`.
 * ------------------------------------------------------------------------ */

interface FakeTab {
  header: string[];
  rows: string[][];
}

interface Call {
  kind: "token" | "grid" | "values-put" | "values-get" | "metadata" | "note";
  tab?: string;
  range?: string;
  body?: unknown;
  url: string;
}

function fakeSheets(tabs: Record<string, FakeTab>) {
  const calls: Call[] = [];
  let nextGid = 700;

  const writeCells = (sheet: FakeTab, sheetRow: number, startColumn: number, values: string[]) => {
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
      calls.push({ kind: "token", url });
      return Response.json({ access_token: "tok-test", expires_in: 3600 });
    }
    const decoded = decodeURIComponent(url);

    if (method === "GET" && decoded.includes("includeGridData=true")) {
      const rangeParam = /[?&]ranges=([^&]+)/.exec(decoded)?.[1] ?? "";
      const [tabRaw, a1 = ""] = rangeParam.split("!");
      const tab = tabRaw.replace(/^'|'$/g, "");
      calls.push({ kind: "grid", tab, range: a1, url: decoded });
      const sheet = tabs[tab];
      if (!sheet) return new Response("Unable to parse range", { status: 400 });
      const rowData = [sheet.header, ...sheet.rows].map((row) => ({
        values: row.map((cell) =>
          String(cell ?? "") === "" ? {} : { userEnteredValue: { stringValue: cell } },
        ),
      }));
      return Response.json({ sheets: [{ properties: { title: tab }, data: [{ rowData }] }] });
    }

    // Metadatos del libro: el `sheetId` numérico de la pestaña (para la nota).
    if (method === "GET" && !decoded.includes("/values/")) {
      calls.push({ kind: "metadata", url: decoded });
      return Response.json({
        sheets: Object.keys(tabs).map((title) => ({
          properties: { title, sheetId: nextGid + Object.keys(tabs).indexOf(title) },
        })),
      });
    }

    if (method === "POST" && decoded.endsWith(":batchUpdate")) {
      calls.push({ kind: "note", body: JSON.parse(String(init?.body)), url: decoded });
      return Response.json({ spreadsheetId: SHEET_ID, replies: [] });
    }

    const afterValues = decoded.slice(decoded.indexOf("/values/") + "/values/".length);
    if (!afterValues) return new Response("unsupported", { status: 400 });
    const raw = afterValues.split("?")[0];
    const bang = raw.indexOf("!");
    const tab = (bang >= 0 ? raw.slice(0, bang) : raw).replace(/^'|'$/g, "");
    const range = bang >= 0 ? raw.slice(bang + 1) : "";
    const sheet = tabs[tab];

    if (method === "PUT") {
      const body = JSON.parse(String(init?.body)) as { values: string[][] };
      calls.push({ kind: "values-put", tab, range, body, url: decoded });
      if (!sheet) return new Response("Unable to parse range", { status: 400 });
      const start = /^([A-Z]+)(\d+)/.exec(range);
      const first = Number(start?.[2] ?? "1");
      const column =
        [...(start?.[1] ?? "A")].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0) - 1;
      body.values.forEach((values, offset) => writeCells(sheet, first + offset, column, values));
      return Response.json({});
    }

    calls.push({ kind: "values-get", tab, range, url: decoded });
    if (!sheet) return new Response("Unable to parse range", { status: 400 });
    return Response.json({ values: [sheet.header] });
  };

  return { calls, fetchFn };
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
  return JSON.stringify({ client_email: "test@proj.iam.gserviceaccount.com", private_key: pem });
}

/** Fila del ancho de la cabecera con los valores dados por NOMBRE de columna. */
function rowOf(values: Record<string, string>): string[] {
  const row = LEADS_HEADER.map(() => "");
  for (const [name, value] of Object.entries(values)) row[colIndex(name)] = value;
  return row;
}

/** La hoja viva: `LEADS` (con un lead y una fila de totales al fondo) y el histórico. */
function liveTabs(): Record<string, FakeTab> {
  return {
    [INGESTA_TAB]: {
      header: [...LEADS_HEADER],
      rows: [
        rowOf({ ID: "dt-previo", NOMBRE: "Paciente previo", FECHA: "2026-12-01T09:00:00.000Z" }),
        [],
        [],
        [],
        [],
        // Fila de totales de la clínica, muy abajo y SIN NOMBRE: no es un alta.
        rowOf({ "PRESUPUESTO (€)": "219785", "ACEPTADO (€)": "107740" }),
      ],
    },
    [DOCTOR_TOURON_FROZEN_TAB]: {
      header: [
        "FECHA ENTRADA",
        "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
        "NOMBRE",
        "MÓVIL",
        "EMAIL",
        "CAMPAÑA",
      ],
      rows: [],
    },
  };
}

/**
 * Índice, dentro de `rows`, de la fila nueva: el último `NOMBRE` está en la
 * fila 2 de la hoja, así que el alta entra en la 3 (`rows[1]`), por encima de
 * la fila de totales.
 */
const NUEVA_FILA = 1;

async function run(
  lead: LeadRow,
  tabs: Record<string, FakeTab>,
): Promise<{
  calls: Call[];
  tabs: Record<string, FakeTab>;
  resultado: Awaited<ReturnType<typeof doctorTouronAdapter.persistLead>>;
}> {
  vi.useFakeTimers({ now: new Date(FECHA) });
  const fake = fakeSheets(tabs);
  setDoctorTouronFetch(fake.fetchFn);
  const env: Env = { GOOGLE_SA_JSON: await makeSaJson() };
  const resultado = await doctorTouronAdapter.persistLead(lead, env);
  return { calls: fake.calls, tabs, resultado };
}

afterEach(() => {
  resetDoctorTouronFetch();
  resetSheetsFetch();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("doctor touron jornada-impl-octubre · la landing", () => {
  it("el formulario envía slug fijo jornada-impl-octubre", () => {
    const src = read("src/components/FormLeadTouron.astro");
    expect(src).toContain('slug: "jornada-impl-octubre"');
  });

  it("email opcional en el formulario (sin required, con placeholder)", () => {
    const src = read("src/components/FormLeadTouron.astro");
    expect(src).toContain('placeholder="Tu email (opcional)"');
    expect(src).not.toMatch(/name="email"[^>]*required/);
  });

  it("validate acepta el slug y lo guarda en la fila; email opcional", () => {
    const r = validateLead({
      clinic: "doctor-touron",
      slug: "jornada-impl-octubre",
      nombre: "Ana",
      telefono: "612345678",
      horario: "manana",
      consent: true,
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.row.slug).toBe("jornada-impl-octubre");
      expect(r.row.email).toBeUndefined();
    }
  });

  it("CAMPAÑA usa utm_campaign y si no hay, el slug (sin mezclar orígenes)", () => {
    const base = { nombre: "Ana", telefono: "612345678", consent: true as const, clinic: "doctor-touron", utms: {} };
    expect(resolveDoctorTouronCampaign({ ...base, slug: "jornada-impl-octubre" })).toBe("jornada-impl-octubre");
    expect(
      resolveDoctorTouronCampaign({ ...base, slug: "jornada-impl-octubre", utms: { utm_campaign: "oct-meta" } }),
    ).toBe("oct-meta");
    expect(resolveDoctorTouronCampaign({ ...base })).toBe("");
  });
});

describe("doctor touron · el destino es la `LEADS` del estándar", () => {
  it("el adaptador escribe en `LEADS` y el histórico `LEADS_IMPLANTES` queda congelado", () => {
    expect(SHEET_TAB_DOCTOR_TOURON).toBe("LEADS");
    expect(DOCTOR_TOURON_FROZEN_TAB).toBe("LEADS_IMPLANTES");
    // Repuntar el destino a la pestaña congelada es el error que esta prueba impide.
    expect(SHEET_TAB_DOCTOR_TOURON).not.toBe(DOCTOR_TOURON_FROZEN_TAB);
  });

  it("la cabecera declarada es la fila 1 VIVA (30 columnas, bloque técnico primero)", () => {
    expect([...DOCTOR_TOURON_SHEET_HEADER]).toEqual(LEADS_HEADER);
    // Todas las columnas que la app aporta están en la cabecera real.
    for (const nombre of DOCTOR_TOURON_LEADS_OWNED_COLUMNS) {
      expect(DOCTOR_TOURON_SHEET_HEADER, nombre).toContain(nombre);
    }
    // Las columnas de la clínica no se declaran como propias.
    for (const nombre of CLINIC_COLUMNS) {
      expect(DOCTOR_TOURON_LEADS_OWNED_COLUMNS).not.toContain(nombre);
    }
  });

  it("la fila lleva cada valor bajo su NOMBRE, con FECHA real, teléfono como texto y DETALLE con el horario", async () => {
    const tabs = liveTabs();
    const { calls, tabs: hoja } = await run(LEAD, tabs);

    // La fila 1 viva no se reescribe ni se amplía.
    expect(hoja[INGESTA_TAB].header).toEqual(LEADS_HEADER);
    expect(calls.some((call) => call.kind === "values-put" && /^A1:/.test(call.range ?? ""))).toBe(false);

    // Último NOMBRE en la fila 2 (la de totales no tiene NOMBRE) → alta en la 3.
    const escrituras = calls.filter((call) => call.kind === "values-put");
    expect(escrituras).toHaveLength(1);
    expect(escrituras[0].tab).toBe(INGESTA_TAB);
    // 30 columnas (A..AD): el ancho de la fila 1 viva, ni una columna de más.
    expect(escrituras[0].range).toBe("A3:AD3");

    const nueva = hoja[INGESTA_TAB].rows[NUEVA_FILA];
    expect(nueva).toHaveLength(LEADS_HEADER.length);
    // Bloque técnico: ID del alta (uuid), slug y la atribución cruda.
    expect(nueva[colIndex("ID")]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(nueva[colIndex("SLUG")]).toBe("impl");
    expect(nueva[colIndex("UTM_SOURCE")]).toBe("meta");
    expect(nueva[colIndex("UTM_CAMPAIGN")]).toBe(CAMPANA_ID);
    // `CAMPAÑA` es el nombre legible de esa campaña, no el id.
    expect(nueva[colIndex("CAMPAÑA")]).toBe(CAMPANA_LABEL);
    // `FECHA` sigue siendo el instante de entrada (intacto); la hoja lo formatea.
    // La hoja escribe con USER_ENTERED y locale es_ES: un ISO 8601 NO se
    // interpreta como fecha y se queda como texto. La celda va en el formato de
    // la casa, con hora de dos cifras (09-12: Touron escribió el ISO en crudo).
    const fechaCelda = String(nueva[colIndex("FECHA")]);
    expect(fechaCelda).toBe("08/12/2026 22:40");
    expect(fechaCelda).toMatch(/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);
    expect(fechaCelda).not.toContain("T");
    expect(nueva[colIndex("NOMBRE")]).toBe(LEAD.nombre);
    // El apóstrofo es la marca de texto de `USER_ENTERED`: el `+` no se pierde.
    expect(nueva[colIndex("TELEFONO")]).toBe(`'${LEAD.telefono}`);
    expect(nueva[colIndex("EMAIL")]).toBe(LEAD.email);
    expect(nueva[colIndex("ORIGEN")]).toBe("Implantes");
    // El horario ya no vive en la columna de la clínica: viaja en `DETALLE`.
    expect(nueva[colIndex("DETALLE")]).toBe("Horario: Mañana");
    // Las columnas de la clínica quedan vacías (S4).
    for (const nombre of CLINIC_COLUMNS) expect(nueva[colIndex(nombre)], nombre).toBe("");

    // `DETALLE` deja además su nota en la MISMA fila y columna.
    const nota = calls.find((call) => call.kind === "note");
    expect(nota, "la nota del DETALLE").toBeDefined();
    const peticion = (nota!.body as {
      requests: Array<{
        updateCells: {
          range: { sheetId: number; startRowIndex: number; startColumnIndex: number };
          rows: Array<{ values: Array<{ note?: string }> }>;
          fields: string;
        };
      }>;
    }).requests[0].updateCells;
    expect(peticion.range.startRowIndex).toBe(2);
    expect(peticion.range.startColumnIndex).toBe(colIndex("DETALLE"));
    expect(peticion.fields).toBe("note");
    expect(peticion.rows[0].values[0].note).toBe("Horario: Mañana");

    // Y la pestaña histórica no recibe NI UNA llamada.
    expect(calls.filter((call) => call.tab === DOCTOR_TOURON_FROZEN_TAB)).toEqual([]);
    expect(calls.filter((call) => call.url.includes("LEADS_IMPLANTES"))).toEqual([]);
    expect(hoja[DOCTOR_TOURON_FROZEN_TAB].rows).toEqual([]);
  });

  it("sin `utm_campaign` la atribución cruda queda vacía y CAMPAÑA cae al slug", async () => {
    const tabs = liveTabs();
    const { tabs: hoja } = await run({ ...LEAD, slug: "jornada-impl-octubre", email: undefined, utms: {} }, tabs);
    const nueva = hoja[INGESTA_TAB].rows[NUEVA_FILA];
    expect(nueva[colIndex("UTM_CAMPAIGN")]).toBe("");
    expect(nueva[colIndex("CAMPAÑA")]).toBe("jornada-impl-octubre");
    // Sin email no se inventa nada: la celda queda vacía y el alta sigue.
    expect(nueva[colIndex("EMAIL")]).toBe("");
  });

  it("el alta devuelve el MISMO `lead_id` que escribe en la columna `ID` (el smoke busca por ahí)", async () => {
    const tabs = liveTabs();
    const { tabs: hoja, resultado } = await run(LEAD, tabs);
    const idEscrito = hoja[INGESTA_TAB].rows[NUEVA_FILA][colIndex("ID")];
    expect(idEscrito).toMatch(/^[0-9a-f-]{36}$/);
    expect(resultado).toEqual({ id: idEscrito });
  });

  it("si la fila 1 viva no declara una columna de la app, escribe el resto y avisa", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const tabs = liveTabs();
    tabs[INGESTA_TAB].header = LEADS_HEADER.filter((name) => name !== "DETALLE");
    const { tabs: hoja } = await run(LEAD, tabs);

    const aviso = warn.mock.calls.find((args) => args[0] === "doctor_touron_leads_columnas_faltantes");
    expect(aviso?.[1]).toEqual(["DETALLE"]);
    // El alta no se pierde: la fila se escribe con el resto de columnas.
    const nueva = hoja[INGESTA_TAB].rows[NUEVA_FILA];
    expect(nueva[colIndex("NOMBRE")]).toBe(LEAD.nombre);
    expect(nueva[colIndex("ID")]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("una fila 1 vacía se corta: no hay columna donde alinear el alta", async () => {
    const tabs = liveTabs();
    tabs[INGESTA_TAB].header = [];
    await expect(run(LEAD, tabs)).rejects.toThrow("sheets_header_mismatch");
  });

  it("doctorTouronCells declara sólo las columnas de la app, por nombre", () => {
    const cells = doctorTouronCells({ ...LEAD, lead_id: "dt-1" }, FECHA);
    expect(Object.keys(cells).sort()).toEqual([...DOCTOR_TOURON_LEADS_OWNED_COLUMNS].sort());
  });
});

/* -------------------------------------------------------------------------- *
 * Camino COMPARTIDO de escritura anclada (`ensureHeaderAndAppend` +
 * `findLastContentRow`), el que usan las pestañas de clínica de los
 * adaptadores. Doctor Tourón ya no pasa por aquí, pero el helper sigue vivo y estas
 * pruebas fijan su comportamiento con pestañas neutras.
 * ------------------------------------------------------------------------ */

/** Fake para escaneos por bloques: `content` mapea fila (1-based) → celdas. */
function fakeSheetApi(
  content: Map<number, string[]>,
  calls: { url: string; method: string; body?: string }[] = [],
) {
  return (async (url: string, init?: { method?: string; body?: string }) => {
    const method = init?.method ?? "GET";
    calls.push({ url, method, body: init?.body ? String(init.body) : undefined });
    if (method !== "GET") return Response.json({});
    const decoded = decodeURIComponent(url);
    const header = content.get(1) ?? [];
    if (decoded.includes("!1:1")) {
      return Response.json(header.length > 0 ? { values: [header] } : { values: [] });
    }
    const m = decoded.match(/!A(\d+):[A-Z]+(\d+)$/);
    if (!m) return Response.json({ values: [] });
    const start = Number(m[1]);
    const end = Number(m[2]);
    let lastRow = start - 1;
    for (let r = start; r <= end; r += 1) if (content.has(r)) lastRow = r;
    if (lastRow < start) return Response.json({ values: [] });
    const values: string[][] = [];
    for (let r = start; r <= lastRow; r += 1) {
      const cells = content.get(r) ?? [];
      values.push(header.map((_, i) => cells[i] ?? ""));
    }
    return Response.json({ values });
  }) as typeof fetch;
}

/**
 * Fila 1 viva de una pestaña de campaña con 32 columnas (A..AF) heredadas de una
 * plantilla: NOMBRE en C y CAMPAÑA en Y (25).
 */
const FAMILY_LIVE_HEADER: string[] = [
  "FECHA ENTRADA",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
  "INTENTO CONTACTO #1",
  "INTENTO CONTACTO #2",
  "INTENTO CONTACTO #3",
  "ENLACE WHATSAPP",
  "FECHA DE CITA",
  "PRESUPUESTO",
  "ESTADO",
  ...new Array(12).fill(""),
  "CAMPAÑA",
  ...new Array(7).fill(""),
];

/** Fila de 32 celdas a partir de un mapa columna (1-based) → valor. */
function familyRow(cells: Record<number, string>): string[] {
  const row = new Array(FAMILY_LIVE_HEADER.length).fill("");
  for (const [col, value] of Object.entries(cells)) row[Number(col) - 1] = value;
  return row;
}

describe("escritura anclada compartida (la usan las pestañas de clínica)", () => {
  it("placeAfterLastContentRow escribe con PUT en A justo debajo del último lead (sin POST append)", async () => {
    const live = ["FECHA", "HORARIO", "NOMBRE", "MÓVIL", "EMAIL", "CAMPAÑA"];
    const calls: { url: string; method: string; body?: string }[] = [];
    const fetchFn = (async (url: string, init?: { method?: string; body?: string }) => {
      const method = init?.method ?? "GET";
      calls.push({ url, method, body: init?.body ? String(init.body) : undefined });
      if (method === "GET" && decodeURIComponent(url).includes("!1:1")) {
        return Response.json({ values: [live] });
      }
      if (method === "GET") {
        const m = decodeURIComponent(url).match(/A(\d+):[A-Z]+(\d+)/);
        if (m && Number(m[1]) > 1) return Response.json({ values: [] });
        return Response.json({
          values: [
            live,
            ["2026-10-24T10:00:00.000Z", "manana", "A", "600000001", "", ""],
            ["", "", "", "", "", ""],
            ["", "", "", "", "", ""],
            ["", "", "", "", "", "=SUM(F1:F4)"],
          ],
        });
      }
      return Response.json({});
    }) as typeof fetch;
    const where = await ensureHeaderAndAppend({
      fetchFn,
      accessToken: "tok",
      sheetId: "sheet-1",
      tab: "TAB DE CAMPAÑA",
      header: [...live],
      row: ["F", "manana", "Prueba", "600000099", "", "jornada-impl-octubre"],
      placeAfterLastContentRow: true,
    });
    // La última fila con contenido es la 5 (totales con SUM): PUT en A6:F6.
    expect(where).toBe("'TAB DE CAMPAÑA'!A6:F6");
    expect(calls.some((c) => c.method === "POST" && c.url.includes(":append"))).toBe(false);
    const put = calls.find((c) => c.method === "PUT" && decodeURIComponent(c.url).includes("A6:F6"));
    expect(put).toBeDefined();
    expect(JSON.parse(put!.body!).values).toEqual([
      ["F", "manana", "Prueba", "600000099", "", "jornada-impl-octubre"],
    ]);
  });

  it("escanea SOLO las columnas declaradas: un valor suelto en BK no mueve el ancla", async () => {
    const live = ["ID", "FECHA ENTRADA", "NOMBRE", "MÓVIL", "EMAIL", "SLUG"];
    const calls: { url: string; method: string }[] = [];
    const fetchFn = (async (url: string, init?: { method?: string; body?: string }) => {
      const method = init?.method ?? "GET";
      calls.push({ url, method });
      if (method === "GET" && decodeURIComponent(url).includes("!1:1")) {
        return Response.json({ values: [live] });
      }
      if (method === "GET") {
        const m = decodeURIComponent(url).match(/A(\d+):([A-Z]+)(\d+)/);
        if (!m) return Response.json({ values: [] });
        const start = Number(m[1]);
        if (start > 1) {
          if (start === 401) {
            const fila = new Array(63).fill("");
            fila[62] = "nota interna";
            return Response.json({ values: [fila] });
          }
          return Response.json({ values: [] });
        }
        return Response.json({
          values: [
            live,
            ["id-1", "2026-10-25", "Uno", "600000001", "", "x"],
            ["id-2", "2026-10-26", "Dos", "600000002", "", "x"],
          ],
        });
      }
      return Response.json({});
    }) as typeof fetch;

    const where = await ensureHeaderAndAppend({
      fetchFn,
      accessToken: "tok",
      sheetId: "sheet-1",
      tab: "TAB DE CAMPAÑA",
      header: [...live],
      row: ["id-3", "2026-10-27", "Tres", "600000003", "", "jornada-impl-octubre"],
      placeAfterLastContentRow: true,
    });

    expect(where).toBe("'TAB DE CAMPAÑA'!A4:F4");
    const escaneos = calls.filter(
      (c) => c.method === "GET" && !decodeURIComponent(c.url).includes("!1:1") && /A\d+:/.test(decodeURIComponent(c.url)),
    );
    expect(escaneos.length).toBeGreaterThan(0);
    for (const e of escaneos) expect(decodeURIComponent(e.url)).not.toContain("BK");
  });

  it("con anchorColumn, una fila de totales no empuja el lead al fondo", async () => {
    const content = new Map<number, string[]>();
    content.set(1, [...FAMILY_LIVE_HEADER]);
    content.set(
      214,
      familyRow({ 1: "2026-10-01T10:00:00.000Z", 2: "manana", 3: "Luisa Pabon", 4: "600000214", 5: "luisa@example.com", 25: "jornada-impl-octubre" }),
    );
    // Último lead real, SIN nada en A (medido en vivo en la pestaña familia).
    content.set(
      215,
      familyRow({ 3: "Mercedes Pintos", 4: "600000215", 9: "https://wa.me/600000215", 11: "3.500", 15: "pendiente", 16: "219785", 17: "107740", 18: "71665" }),
    );
    // Totales de la plantilla, solo P/Q/R (nada de NOMBRE).
    content.set(228, familyRow({ 16: "219.785,00 €", 17: "107.740,00 €", 18: "71.665,00 €" }));
    const calls: { url: string; method: string; body?: string }[] = [];

    const declarada = FAMILY_LIVE_HEADER.filter((name) => name.trim().length > 0);
    const fila = declarada.map(
      (name) =>
        ({ NOMBRE: "Prueba", CAMPAÑA: "jornada-impl-octubre" })[
          name as "NOMBRE" | "CAMPAÑA"
        ] ?? "",
    );

    const where = await ensureHeaderAndAppend({
      fetchFn: fakeSheetApi(content, calls),
      accessToken: "tok",
      sheetId: "sheet-1",
      tab: "TAB DE CAMPAÑA",
      header: declarada,
      row: fila,
      placeAfterLastContentRow: true,
      anchorColumn: 3,
    });

    // El ancla es el último NOMBRE (fila 215) → PUT en la 216, encima de los totales.
    expect(where).toBe("'TAB DE CAMPAÑA'!A216:AF216");
    expect(calls.some((c) => c.method === "PUT" && decodeURIComponent(c.url).includes("A229:"))).toBe(false);
    const put = calls.find((c) => c.method === "PUT" && decodeURIComponent(c.url).includes("A216:AF216"));
    expect(put).toBeDefined();
    const values = JSON.parse(put!.body!).values[0];
    expect(values).toHaveLength(FAMILY_LIVE_HEADER.length);
    expect(values[2]).toBe("Prueba");
    expect(values[24]).toBe("jornada-impl-octubre");
  });

  it("preserve: sin anchorColumn, findLastContentRow sigue contando cualquier celda del ancho", async () => {
    const content = new Map<number, string[]>();
    content.set(1, [...FAMILY_LIVE_HEADER]);
    content.set(228, familyRow({ 16: "219.785,00 €", 17: "107.740,00 €", 18: "71.665,00 €" }));
    const fetchFn = fakeSheetApi(content);

    expect(
      await findLastContentRow({ fetchFn, accessToken: "tok", sheetId: "sheet-1", tab: "TAB DE CAMPAÑA", width: 32 }),
    ).toBe(228);
    expect(
      await findLastContentRow({
        fetchFn,
        accessToken: "tok",
        sheetId: "sheet-1",
        tab: "TAB DE CAMPAÑA",
        width: 32,
        anchorColumn: 3,
      }),
    ).toBe(1);
    const sinNombre = new Map<number, string[]>([[1, ["FECHA", "HORARIO"]]]);
    expect(
      await findLastContentRow({
        fetchFn: fakeSheetApi(sinNombre),
        accessToken: "tok",
        sheetId: "sheet-1",
        tab: "TAB DE CAMPAÑA",
        width: 2,
        anchorColumn: 3,
      }),
    ).toBe(0);
  });
});
