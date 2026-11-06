/**
 * Landing de implantes de KP Dental (`/impl`): ingesta en la hoja de la
 * clínica, formulario de paciente y aviso por email.
 *
 * Specs: S4/S5 (adaptador de 30 columnas y append acotado), S2/S3 (ruta y
 * formulario), S6 (redirect al /gracias genérico) y S7 (aviso BREVO con código
 * de asunto propio). S8 es despliegue y no se ejerce aquí.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  KP_DENTAL_SHEET_HEADER,
  KP_DENTAL_TAB,
  kpDentalAdapter,
  kpIngestaHeader,
  kpIngestaTab,
  kpCampaignCells,
  resetKpDentalFetch,
  resolveKpCampaign,
  resolveKpLeadId,
  setKpDentalFetch,
} from "../functions/api/adapters/kp-dental";
import type { FetchLike } from "../functions/api/adapters/sheets";
import {
  GOI_SHEET_HEADER,
  WHATSAPP_LINK_FORMULA,
} from "../functions/api/adapters/goi";
import type { Env, LeadAdapter, LeadRow } from "../functions/api/adapters/base";
import { clinicSheet } from "../functions/api/_lib/sheetContract";
import { DEFAULT_NOTIFY_TO, resolveNotifyTo } from "../functions/api/_lib/notify";
import { clearRateLimit, handleLeadRequest, redirectFor } from "../functions/api/lead";
import { adapterFor } from "../src/pages/api/lead";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

const SHEET_ID = "1rx9kyOhd6Rv8gg_BVhO3S5zvN95HYpCjwMK6C3nOE4U";
const FECHA = "2026-11-06T10:20:30.400Z";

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

interface Call {
  url: string;
  method: string;
  values?: string[][];
}

/** Seam de Google Sheets: token, fila 1 viva y append. Registra cada llamada. */
function mockSheets(opts: { header?: string[] } = {}) {
  const calls: Call[] = [];
  const header = opts.header ?? [...KP_DENTAL_SHEET_HEADER];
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
      // Cada pestaña devuelve SU fila 1: la cola de implantes su contrato de 30
      // columnas y la ingesta su cabecera viva (14 columnas, A..N).
      const decoded = decodeURIComponent(url);
      if (decoded.includes(`'${kpIngestaTab()}'!`)) {
        return Response.json({ values: [[...LIVE_INGESTA_HEADER]] });
      }
      return Response.json({ values: [header] });
    }
    if (url.includes(":append")) {
      return Response.json({ updates: { updatedRange: `'${KP_DENTAL_TAB}'!A2:AD2` } });
    }
    return Response.json({});
  };
  setKpDentalFetch(fn);
  return { calls };
}

const okAdapter: LeadAdapter = {
  async persistLead() {
    return undefined;
  },
};

describe("S4 · contrato de 30 columnas clonado de GOI", () => {
  it("declara los mismos 30 nombres y en el mismo orden que la cola de GOI", () => {
    expect(KP_DENTAL_SHEET_HEADER).toHaveLength(30);
    expect(KP_DENTAL_SHEET_HEADER).toEqual([...GOI_SHEET_HEADER]);
    expect(KP_DENTAL_SHEET_HEADER[0]).toBe("FECHA");
    expect(KP_DENTAL_SHEET_HEADER[9]).toBe("ENLACE WHATSAPP");
    expect(KP_DENTAL_SHEET_HEADER[26]).toBe("ID");
    expect(KP_DENTAL_SHEET_HEADER.slice(27)).toEqual(["UTM_SOURCE", "UTM_MEDIUM", "UTM_CAMPAIGN"]);
    expect(KP_DENTAL_TAB).toBe("LEADS_IMPLANTES");
  });

  it("no aporta el enlace de WhatsApp: la columna del dueño ya trae su fórmula", () => {
    const cells = kpCampaignCells(lead, FECHA);
    expect(KP_DENTAL_SHEET_HEADER[9]).toBe("ENLACE WHATSAPP");
    // La fórmula del enlace vive en la hoja y se rellena desde el móvil (D):
    // escribirla desde la app la borraría, así que no se aporta ni con el
    // nombre legacy ni con el que usa hoy la pestaña.
    expect(cells["ENLACE WHATSAPP"]).toBeUndefined();
    expect(cells["CONTACTO WHATSAPP"]).toBeUndefined();
  });

  it("aporta contacto, ID y atribución, y nada más", () => {
    const cells = kpCampaignCells(lead, FECHA);

    expect(cells["FECHA"]).toBe(FECHA);
    expect(cells["FECHA ENTRADA"]).toBe(FECHA);
    expect(cells["NOMBRE"]).toBe("Ana Pérez");
    expect(cells["TELEFONO"]).toBe("+34600111222");
    // MÓVIL es el nombre vivo del teléfono: el enlace de WhatsApp se rellena solo.
    expect(cells["MÓVIL"]).toBe("+34600111222");
    expect(cells["EMAIL"]).toBe("ana@example.com");
    expect(cells["HORARIO PARA LLAMAR / MOTIVO DE CONSULTA"]).toBe("tarde");
    expect(cells["ID"]).toMatch(/^kp-[0-9a-f]{16}$/);
    expect(cells["UTM_SOURCE"]).toBe("meta");
    expect(cells["UTM_MEDIUM"]).toBe("cpc");
    expect(cells["UTM_CAMPAIGN"]).toBe("implantes-madrid");

    // Lista cerrada: el resto de la hoja es de la clínica.
    expect(Object.keys(cells).sort()).toEqual(
      [
        "FECHA",
        "FECHA ENTRADA",
        "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
        "NOMBRE",
        "TELEFONO",
        "MÓVIL",
        "EMAIL",
        "ID",
        "UTM_SOURCE",
        "UTM_MEDIUM",
        "UTM_CAMPAIGN",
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
    // Un lead_id explícito del flujo existente se respeta tal cual.
    expect(resolveKpLeadId({ ...lead, lead_id: " lead-1 " })).toBe("lead-1");
  });
});

describe("S5 · primera fila libre y values.update acotado", () => {
  afterEach(() => {
    resetKpDentalFetch();
    clearRateLimit();
  });

  it("escribe con values.update en la primera fila libre, nunca con values.append", async () => {
    const sa = await makeSaJson();
    const tabs = dualTabs();
    const { calls } = dualSheets(tabs);

    await kpDentalAdapter.persistLead(lead, {
      SHEET_ID_KP_DENTAL: SHEET_ID,
      GOOGLE_SA_JSON: sa,
    });

    // Nada de append en la campaña: con el tab formateado entero acaba en la última
    // fila CON FORMATO. (La ingesta `LEADS` sí sigue usando append: no cambia.)
    expect(calls.filter((call) => call.append && call.tab === KP_DENTAL_TAB)).toHaveLength(0);
    // Vocabulario declarado de 30 columnas: contacto A..E y atribución AA..AD.
    const writes = calls.filter((call) => call.method === "PUT");
    expect(writes.map((call) => call.range)).toEqual(["A2:E2", "AA2:AD2"]);
    expect(writes[0].url).toContain(
      `https://sheets.googleapis.com/v4/spreadsheets/${SHEET_ID}/values/`,
    );
    expect(writes[0].url).toContain(`'${KP_DENTAL_TAB}'!A2:E2?valueInputOption=USER_ENTERED`);
    expect(writes[1].url).toContain(`'${KP_DENTAL_TAB}'!AA2:AD2?valueInputOption=USER_ENTERED`);
    // La cabecera (fila 1) no se escribe nunca; el barrido de filas sí la lee.
    expect(calls.filter((call) => call.method === "PUT" && call.url.includes("!A1:"))).toHaveLength(0);

    const row = byName(KP_DENTAL_SHEET_HEADER, tabs[KP_DENTAL_TAB].rows[0]);
    expect(row["FECHA"]).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(row["NOMBRE"]).toBe("Ana Pérez");
    expect(row["TELEFONO"]).toBe("+34600111222");
    expect(row["EMAIL"]).toBe("ana@example.com");
    // El enlace ya no lo escribe la app: la columna del dueño trae su fórmula.
    expect(row["ENLACE WHATSAPP"]).toBe("");
    expect(row["ID"]).toMatch(/^kp-[0-9a-f]{16}$/);
    expect(row["UTM_SOURCE"]).toBe("meta");
    expect(row["UTM_CAMPAIGN"]).toBe("implantes-madrid");
  });

  it("lee la fila 1 y la fila destino, y nunca reescribe la cabecera", async () => {
    const sa = await makeSaJson();
    const { calls } = dualSheets(dualTabs());

    await kpDentalAdapter.persistLead(lead, {
      SHEET_ID_KP_DENTAL: SHEET_ID,
      GOOGLE_SA_JSON: sa,
    });

    const headerRead = calls.find(
      (call) => call.method === "GET" && call.tab === KP_DENTAL_TAB && call.range === "1:1",
    );
    expect(headerRead).toBeDefined();
    // La fila destino se lee con FORMULA antes de escribir: así nada se pisa.
    const rowRead = calls.find(
      (call) => call.method === "GET" && call.tab === KP_DENTAL_TAB && call.range === "A2:AD2",
    );
    expect(rowRead).toBeDefined();
    expect(rowRead!.url).toContain("valueRenderOption=FORMULA");
    // Ningún PUT sobre la fila 1: el header y su formato son del dueño.
    expect(calls.filter((call) => call.method === "PUT" && /^A1:/.test(call.range))).toHaveLength(0);
  });

  it("falla con missing SHEET_ID_KP_DENTAL sin tocar la red", async () => {
    const sa = await makeSaJson();
    const { calls } = mockSheets();

    await expect(kpDentalAdapter.persistLead(lead, { GOOGLE_SA_JSON: sa })).rejects.toThrow(
      "missing SHEET_ID_KP_DENTAL",
    );
    expect(calls).toHaveLength(0);
  });

  it("SHEETS_MOCK=1 no toca Google (stub local)", async () => {
    const { calls } = mockSheets();
    await expect(kpDentalAdapter.persistLead(lead, { SHEETS_MOCK: "1" })).resolves.toBeUndefined();
    expect(calls).toHaveLength(0);
  });
});

describe("S4 · registro de la planilla", () => {
  it("declara la hoja, la cola de implantes y su ingesta en el contrato", () => {
    const entry = clinicSheet("kp-dental");
    expect(entry).toBeDefined();
    expect(entry!.sheetId).toBe(SHEET_ID);
    expect(entry!.ingestaTab).toBe("LEADS");
    expect(entry!.queues.map((queue) => queue.tab)).toEqual([KP_DENTAL_TAB]);
    expect(entry!.queues[0].identity).toEqual({ motivo: true });
  });

  it("el adaptador de la clínica es el de KP, no el genérico", () => {
    expect(adapterFor("kp-dental")).toBe(kpDentalAdapter);
  });
});

/* --------------------------------------------------------------------------
 * S9 · dual-write a la ingesta consolidada `LEADS`.
 *
 * Doble escritura decidida por el usuario (L3): `LEADS` es donde caen TODOS
 * los leads sin importar la campaña y guarda los datos técnicos (ID, SLUG,
 * UTMs, horario); `LEADS_IMPLANTES` es la cola de trabajo de la clínica. Se
 * conserva el patrón de GOI: la cola manda y la ingesta es best-effort.
 * ------------------------------------------------------------------------ */

interface IngestaTab {
  header: string[];
  rows: string[][];
  /**
   * Filas con FORMATO pero sin contenido (el tab del dueño está formateado
   * entero, p. ej. 1048 filas). Si Google devolviera esas celdas como "" dentro
   * del bloque pedido, ninguna debe contar como lead.
   */
  formattedRows?: number;
}

interface DualCall {
  tab: string;
  range: string;
  method: string;
  append: boolean;
  body: unknown;
  url: string;
}

function columnIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Sheets en memoria con varias pestañas: token, GET de fila 1/columna, PUT y append. */
function dualSheets(tabs: Record<string, IngestaTab>, opts: { failOnTab?: string } = {}) {
  const calls: DualCall[] = [];
  const fetchFn: FetchLike = async (url, init) => {
    if (url === "https://oauth2.googleapis.com/token") {
      return Response.json({ access_token: "tok-test", expires_in: 3600 });
    }
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const decoded = decodeURIComponent(url);
    const afterValues = decoded.slice(decoded.indexOf("/values/") + "/values/".length);
    const append = afterValues.includes(":append");
    const raw = append ? afterValues.slice(0, afterValues.indexOf(":append")) : afterValues.split("?")[0];
    const match = /^'(.*)'!(.*)$/.exec(raw);
    const tab = match ? match[1] : raw.replace(/^'|'$/g, "");
    const range = match ? match[2] : "";
    calls.push({ tab, range, method, append, body, url: decoded });

    if (opts.failOnTab === tab) return new Response("upstream boom", { status: 500 });

    const sheet = tabs[tab];
    if (!sheet) return new Response("not found", { status: 404 });
    if (append) {
      const row = (body as { values: string[][] }).values[0];
      sheet.rows.push(row);
      return Response.json({ updates: { updatedRange: `'${tab}'!A${sheet.rows.length + 1}` } });
    }
    if (method === "PUT") {
      const target = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(range);
      const values = (body as { values: string[][] }).values[0];
      if (target && Number(target[2]) === 1) {
        // Fila 1 = cabecera (prohibido en la cola de campaña; el test lo vigila).
        sheet.header = values;
      } else if (target) {
        const rowIndex = Number(target[2]) - 2; // fila 2 → rows[0]
        const startCol = columnIndex(target[1]);
        while (sheet.rows.length <= rowIndex) sheet.rows.push([]);
        const out = sheet.rows[rowIndex];
        values.forEach((value, i) => {
          out[startCol + i] = value;
        });
      }
      return Response.json({});
    }
    if (/^[A-Z]+:[A-Z]+$/.test(range)) {
      const index = columnIndex(range.split(":")[0]);
      return Response.json({
        values: [[sheet.header[index] ?? ""], ...sheet.rows.map((row) => [row[index] ?? ""])],
      });
    }
    const block = /^A(\d+):([A-Z]+)(\d+)$/.exec(range);
    if (block) {
      // Bloque de filas (barrido de la primera fila libre): [header, ...rows].
      const start = Number(block[1]);
      const end = Number(block[3]);
      const width = columnIndex(block[2]) + 1;
      const all = [sheet.header, ...sheet.rows];
      const out: string[][] = [];
      for (let r = start; r <= end; r++) {
        if (r <= all.length) out.push((all[r - 1] ?? []).slice(0, width));
        else if (r <= (sheet.formattedRows ?? 0)) out.push(Array.from({ length: width }, () => ""));
      }
      // Google recorta las filas vacías del final.
      while (out.length > 0 && out[out.length - 1].every((cell) => String(cell ?? "").trim() === "")) {
        out.pop();
      }
      return Response.json(out.length > 0 ? { values: out } : {});
    }
    return Response.json({ values: sheet.header.length > 0 ? [sheet.header] : [] });
  };
  setKpDentalFetch(fetchFn);
  return { calls, fetchFn };
}

function dualTabs(): Record<string, IngestaTab> {
  return {
    [KP_DENTAL_TAB]: { header: [...KP_DENTAL_SHEET_HEADER], rows: [] },
    [kpIngestaTab()]: { header: [...LIVE_INGESTA_HEADER], rows: [] },
  };
}

function appends(calls: DualCall[], tab: string): DualCall[] {
  return calls.filter((call) => call.append && call.tab === tab);
}

function rowOf(call: DualCall): string[] {
  return (call.body as { values: string[][] }).values[0];
}

function byName(header: string[], row: string[]): Record<string, string> {
  return Object.fromEntries(header.map((name, i) => [name, row[i] ?? ""]));
}

/**
 * Cabecera VIVA medida de la pestaña `LEADS` de KP (14 columnas, A..N): la
 * base del contrato + motivo + `NOMBRE Y EDAD DEL NIÑO`, que la hoja ya trae
 * aunque la cola de KP no capture niños hoy.
 */
const LIVE_INGESTA_HEADER = [
  "FECHA ENTRADA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
  "ID",
  "CATEGORIA",
  "SLUG",
  "UTM_SOURCE",
  "UTM_MEDIUM",
  "UTM_CAMPAIGN",
  "UTM_CONTENT",
  "UTM_TERM",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  "NOMBRE Y EDAD DEL NIÑO",
];

describe("S9 · dual-write a la ingesta consolidada LEADS", () => {
  afterEach(() => {
    resetKpDentalFetch();
    clearRateLimit();
    vi.restoreAllMocks();
  });

  it("toma el nombre de la pestaña del contrato y la cabecera viva por NOMBRE", () => {
    const entry = clinicSheet("kp-dental");
    expect(entry!.ingestaTab).toBe("LEADS");
    expect(kpIngestaTab()).toBe("LEADS");
    expect(kpIngestaTab()).toBe(entry!.ingestaTab);
    // Vocabulario declarado: base universal (12) + horario/motivo.
    expect(kpIngestaHeader()).toEqual(LIVE_INGESTA_HEADER.slice(0, 13));
    // La cabecera viva añade la columna del niño al final.
    expect(LIVE_INGESTA_HEADER[13]).toBe("NOMBRE Y EDAD DEL NIÑO");
  });

  it("escribe el lead en LEADS_IMPLANTES y en LEADS con el mismo ID y sus UTMs", async () => {
    const sa = await makeSaJson();
    const tabs = dualTabs();
    const { calls } = dualSheets(tabs);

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
      { SHEET_ID_KP_DENTAL: SHEET_ID, GOOGLE_SA_JSON: sa },
    );

    const campaign = calls.filter((call) => call.method === "PUT" && call.tab === KP_DENTAL_TAB);
    const ingesta = appends(calls, "LEADS");
    expect(campaign.length).toBeGreaterThan(0);
    expect(ingesta).toHaveLength(1);

    // Mismo ID en las dos pestañas: las filas se pueden cruzar.
    const campaignRow = byName(KP_DENTAL_SHEET_HEADER, tabs[KP_DENTAL_TAB].rows[0]);
    const ingestaRow = byName(LIVE_INGESTA_HEADER, rowOf(ingesta[0]));
    expect(resolveKpLeadId({ ...lead })).toMatch(/^kp-[0-9a-f]{16}$/);
    expect(campaignRow["ID"]).toBe(ingestaRow["ID"]);
    expect(ingestaRow["ID"]).toBe(resolveKpLeadId({ ...lead }));

    // Datos técnicos + contacto de la ingesta.
    expect(ingestaRow["NOMBRE"]).toBe("Ana Pérez");
    expect(ingestaRow["MÓVIL"]).toBe("+34600111222");
    expect(ingestaRow["EMAIL"]).toBe("ana@example.com");
    expect(ingestaRow["CATEGORIA"]).toBe("");
    expect(ingestaRow["SLUG"]).toBe("impl");
    expect(ingestaRow["UTM_SOURCE"]).toBe("meta");
    expect(ingestaRow["UTM_MEDIUM"]).toBe("cpc");
    expect(ingestaRow["UTM_CAMPAIGN"]).toBe("implantes-madrid");
    expect(ingestaRow["UTM_CONTENT"]).toBe("ad-1");
    expect(ingestaRow["UTM_TERM"]).toBe("adset-1");
    expect(ingestaRow["HORARIO PARA LLAMAR / MOTIVO DE CONSULTA"]).toBe("tarde");
    expect(ingestaRow["NOMBRE Y EDAD DEL NIÑO"]).toBe("");
    expect(ingestaRow["FECHA ENTRADA"]).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    // La fila escrita tiene el ancho vivo y ambas pestañas la guardan.
    expect(rowOf(ingesta[0])).toHaveLength(LIVE_INGESTA_HEADER.length);
    expect(tabs["LEADS"].rows).toHaveLength(1);
    expect(tabs[KP_DENTAL_TAB].rows).toHaveLength(1);

    // Append acotado a la pestaña de la ingesta: `'LEADS'!A:N`, nunca A1.
    expect(ingesta[0].url).toContain(`'LEADS'!A:N:append?valueInputOption=USER_ENTERED`);
    expect(ingesta[0].url).not.toContain("!A1:");
  });

  it("mapea la columna del niño cuando la cabecera viva la declara", async () => {
    const sa = await makeSaJson();
    const tabs = dualTabs();
    const { calls } = dualSheets(tabs);

    // /impl no pide niño: la columna existe en la hoja y se mapea desde el lead
    // (queda vacía), nunca se resuelve por posición.
    await kpDentalAdapter.persistLead({ ...lead, hijo: "Marta, 9 años" }, {
      SHEET_ID_KP_DENTAL: SHEET_ID,
      GOOGLE_SA_JSON: sa,
    });

    const ingestaRow = byName(LIVE_INGESTA_HEADER, rowOf(appends(calls, "LEADS")[0]));
    expect(ingestaRow["NOMBRE Y EDAD DEL NIÑO"]).toBe("Marta, 9 años");
  });

  it("un fallo de la ingesta no pierde el lead ni hace fallar la petición", async () => {
    const sa = await makeSaJson();
    const tabs = dualTabs();
    const { calls } = dualSheets(tabs, { failOnTab: "LEADS" });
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
      { SHEET_ID_KP_DENTAL: SHEET_ID, GOOGLE_SA_JSON: sa },
      kpDentalAdapter,
      { fetchFn: (async () => new Response(null, { status: 204 })) as unknown as typeof fetch },
    );

    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, redirect: "/gracias?lead_ok=1" });

    // La cola de campaña sí quedó escrita: la fuente de verdad nunca se pierde.
    expect(calls.filter((call) => call.method === "PUT" && call.tab === KP_DENTAL_TAB).length)
      .toBeGreaterThan(0);
    expect(tabs[KP_DENTAL_TAB].rows).toHaveLength(1);
    const campaignRow = byName(KP_DENTAL_SHEET_HEADER, tabs[KP_DENTAL_TAB].rows[0]);
    expect(campaignRow["NOMBRE"]).toBe("Ana Pérez");
    expect(campaignRow["ID"]).toMatch(/^kp-[0-9a-f]{16}$/);

    // La ingesta falló y quedó registrada, pero no rompió nada más.
    expect(appends(calls, "LEADS")).toHaveLength(0);
    expect(tabs["LEADS"].rows).toHaveLength(0);
    expect(
      warn.mock.calls.some((args) => String(args[0]).includes("kp_dental_leads_ingesta_error")),
    ).toBe(true);
  });
});

/* --------------------------------------------------------------------------
 * S5 · primera fila libre, columnas por NOMBRE y cero formato.
 *
 * El dueño formateó `LEADS_IMPLANTES` entero a mano (colores, validaciones y
 * 1048 filas) y le puso su cabecera: 24 columnas A..X, con W sin nombre y con
 * la fórmula del enlace de WhatsApp YA escrita en `CONTACTO WHATSAPP` (F) en
 * todas las filas. Ese "ENLACE WHATSAPP" que se ve en la hoja es la ETIQUETA de
 * la fórmula, no un texto: escribir encima la borraría. Por eso la app no usa
 * `values.append` (Google appendea tras la última fila CON FORMATO), no
 * reescribe la fila 1, no manda formato y no pisa ninguna celda con contenido:
 * solo rellena las celdas de entrada vacías de la primera fila libre.
 * ------------------------------------------------------------------------ */

/**
 * Cabecera VIVA medible de `LEADS_IMPLANTES` (24 columnas, A..X): `CONTACTO
 * WHATSAPP` en vez de `ENLACE WHATSAPP`, `MÓVIL` en vez de `TELEFONO`,
 * `FECHA ENTRADA` en vez de `FECHA`, sin ID ni UTMs, y la columna W vacía.
 */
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

/** Pestañas: la cabecera de campaña que se quiera medir + la ingesta viva. */
function campaignTabs(
  header: string[],
  rows: string[][] = [],
  formattedRows?: number,
): Record<string, IngestaTab> {
  const campaign: IngestaTab = { header: [...header], rows: [...rows] };
  if (formattedRows !== undefined) campaign.formattedRows = formattedRows;
  return {
    [KP_DENTAL_TAB]: campaign,
    [kpIngestaTab()]: { header: [...LIVE_INGESTA_HEADER], rows: [] },
  };
}

/** Fila del tab con solo los valores indicados (por NOMBRE de columna). */
function rowFor(header: string[], values: Record<string, string>): string[] {
  return header.map((name) => values[name] ?? "");
}

/**
 * Estado REAL del tab: la fórmula del enlace ya está en la columna del enlace
 * de TODAS las filas de datos (2..última) y el resto vacío.
 */
function formattedCampaignRows(header: string[], lastRow = 1048): string[][] {
  const linkIndex = header.findIndex(
    (name) => name === "CONTACTO WHATSAPP" || name === "ENLACE WHATSAPP",
  );
  const rows: string[][] = [];
  for (let row = 2; row <= lastRow; row++) {
    rows.push(header.map((_, index) => (index === linkIndex ? WHATSAPP_LINK_FORMULA : "")));
  }
  return rows;
}

/** Escrituras de valores de la cola de campaña (nunca la fila 1). */
function campaignWrites(calls: DualCall[]): DualCall[] {
  return calls.filter(
    (call) => call.method === "PUT" && call.tab === KP_DENTAL_TAB && !/^A1:/.test(call.range),
  );
}

/** Un fallo de cabecera no escribe NADA: ni fila, ni cabecera, ni ingesta. */
function noWrites(calls: DualCall[], tabs: Record<string, IngestaTab>): void {
  expect(calls.filter((call) => call.method === "PUT")).toHaveLength(0);
  expect(calls.filter((call) => call.append && call.tab === KP_DENTAL_TAB)).toHaveLength(0);
  expect(
    tabs[KP_DENTAL_TAB].rows.every((row) =>
      row.every((cell) => cell === "" || cell === WHATSAPP_LINK_FORMULA),
    ),
  ).toBe(true);
  expect(tabs[kpIngestaTab()].rows).toHaveLength(0);
}

describe("S5 · primera fila libre, columnas por NOMBRE y cero formato", () => {
  afterEach(() => {
    resetKpDentalFetch();
    clearRateLimit();
  });

  it("con el tab formateado y F lleno de fórmulas escribe en la fila 2 solo A..E", async () => {
    const sa = await makeSaJson();
    const tabs = campaignTabs(LIVE_CAMPAIGN_HEADER, formattedCampaignRows(LIVE_CAMPAIGN_HEADER));
    const { calls } = dualSheets(tabs);

    await kpDentalAdapter.persistLead(lead, {
      SHEET_ID_KP_DENTAL: SHEET_ID,
      GOOGLE_SA_JSON: sa,
    });

    // El tab trae 1047 filas de datos formateadas: la primera libre es la 2.
    expect(tabs[KP_DENTAL_TAB].rows).toHaveLength(1047);

    const writes = campaignWrites(calls);
    expect(writes).toHaveLength(1);
    expect(writes[0].range).toBe("A2:E2");
    expect(writes[0].url).toContain(`'${KP_DENTAL_TAB}'!A2:E2?valueInputOption=USER_ENTERED`);

    // Nunca append (con el tab formateado acaba en la 1048), nunca la fila 1,
    // nunca un request de formato.
    expect(calls.filter((call) => call.append && call.tab === KP_DENTAL_TAB)).toHaveLength(0);
    expect(calls.filter((call) => call.method === "PUT" && /^A1:/.test(call.range))).toHaveLength(0);
    expect(calls.filter((call) => call.url.includes(":batchUpdate"))).toHaveLength(0);

    const row = tabs[KP_DENTAL_TAB].rows[0];
    const cells = byName(LIVE_CAMPAIGN_HEADER, row);
    expect(cells["FECHA ENTRADA"]).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(cells["HORARIO PARA LLAMAR / MOTIVO DE CONSULTA"]).toBe("tarde");
    expect(cells["NOMBRE"]).toBe("Ana Pérez");
    // MÓVIL se escribe: es lo único que permite devolver la llamada.
    expect(cells["MÓVIL"]).toBe("+34600111222");
    expect(cells["EMAIL"]).toBe("ana@example.com");

    // La fórmula del dueño sigue intacta en la fila nueva y en todas las demás.
    expect(row[5]).toBe(WHATSAPP_LINK_FORMULA);
    tabs[KP_DENTAL_TAB].rows.slice(1).forEach((other) => {
      expect(other[5]).toBe(WHATSAPP_LINK_FORMULA);
    });

    // Nada inventado: ni ID, ni UTMs, ni columnas fuera del bloque de entrada.
    expect(row).not.toContain(resolveKpLeadId(lead));
    expect(row).not.toContain("meta");
    expect(cells["INTENTO CONTACTO #1"]).toBe("");
    expect(cells["ENVIO WHATSAPP"]).toBe("");
    expect(cells["ESTADO"]).toBe("");
    expect(row[22] ?? "").toBe("");

    // El dual-write a LEADS sigue intacto.
    expect(appends(calls, "LEADS")).toHaveLength(1);
    expect(tabs["LEADS"].rows).toHaveLength(1);
  });

  it("un tab formateado a 1048 filas y sin fórmulas también escribe en la fila 2", async () => {
    const sa = await makeSaJson();
    const tabs = campaignTabs(LIVE_CAMPAIGN_HEADER, [], 1048);
    const { calls } = dualSheets(tabs);

    await kpDentalAdapter.persistLead(lead, {
      SHEET_ID_KP_DENTAL: SHEET_ID,
      GOOGLE_SA_JSON: sa,
    });

    const writes = campaignWrites(calls);
    expect(writes).toHaveLength(1);
    expect(writes[0].range).toBe("A2:E2");
  });

  it("con leads ya escritos pone la fila justo debajo del último (ancla NOMBRE)", async () => {
    const sa = await makeSaJson();
    const rows = formattedCampaignRows(LIVE_CAMPAIGN_HEADER);
    rows[0] = rowFor(LIVE_CAMPAIGN_HEADER, { NOMBRE: "Lead 1", "MÓVIL": "600000001" });
    rows[1] = rowFor(LIVE_CAMPAIGN_HEADER, { NOMBRE: "Lead 2", "MÓVIL": "600000002" });
    const tabs = campaignTabs(LIVE_CAMPAIGN_HEADER, rows);
    const { calls } = dualSheets(tabs);

    await kpDentalAdapter.persistLead(lead, {
      SHEET_ID_KP_DENTAL: SHEET_ID,
      GOOGLE_SA_JSON: sa,
    });

    const writes = campaignWrites(calls);
    expect(writes).toHaveLength(1);
    expect(writes[0].range).toBe("A4:E4");
    const written = tabs[KP_DENTAL_TAB].rows;
    expect(byName(LIVE_CAMPAIGN_HEADER, written[2])["NOMBRE"]).toBe("Ana Pérez");
    // Los leads de antes no se tocan.
    expect(byName(LIVE_CAMPAIGN_HEADER, written[0])["NOMBRE"]).toBe("Lead 1");
    expect(byName(LIVE_CAMPAIGN_HEADER, written[1])["NOMBRE"]).toBe("Lead 2");
    expect(written[2][5]).toBe(WHATSAPP_LINK_FORMULA);
  });

  it("si la cabecera declara ENLACE WHATSAPP tampoco se pisa su fórmula", async () => {
    const sa = await makeSaJson();
    const header = ["FECHA ENTRADA", "NOMBRE", "TELEFONO", "EMAIL", "ENLACE WHATSAPP"];
    const tabs = campaignTabs(header, formattedCampaignRows(header));
    const { calls } = dualSheets(tabs);

    await kpDentalAdapter.persistLead(lead, {
      SHEET_ID_KP_DENTAL: SHEET_ID,
      GOOGLE_SA_JSON: sa,
    });

    const writes = campaignWrites(calls);
    expect(writes).toHaveLength(1);
    expect(writes[0].range).toBe("A2:D2");
    const cells = byName(header, tabs[KP_DENTAL_TAB].rows[0]);
    expect(cells["NOMBRE"]).toBe("Ana Pérez");
    expect(cells["TELEFONO"]).toBe("+34600111222");
    expect(cells["EMAIL"]).toBe("ana@example.com");
    expect(cells["ENLACE WHATSAPP"]).toBe(WHATSAPP_LINK_FORMULA);
  });

  it("sin NOMBRE ancla en MÓVIL y no pisa la celda que ya tiene un dato", async () => {
    const sa = await makeSaJson();
    const header = ["FECHA ENTRADA", "MÓVIL", "EMAIL", "CONTACTO WHATSAPP"];
    const rows = formattedCampaignRows(header, 4);
    rows[0] = rowFor(header, { "MÓVIL": "600000001" });
    // EMAIL ya tiene un dato de la clínica en la fila destino: no se toca.
    rows[1] = rowFor(header, {
      EMAIL: "clinica@kp.es",
      "CONTACTO WHATSAPP": WHATSAPP_LINK_FORMULA,
    });
    const tabs = campaignTabs(header, rows);
    const { calls } = dualSheets(tabs);

    await kpDentalAdapter.persistLead(lead, {
      SHEET_ID_KP_DENTAL: SHEET_ID,
      GOOGLE_SA_JSON: sa,
    });

    // Ancla MÓVIL: el último con contenido es la fila 2 → escribe en la 3.
    const writes = campaignWrites(calls);
    expect(writes.map((call) => call.range)).toEqual(["A3:B3"]);
    const cells = byName(header, tabs[KP_DENTAL_TAB].rows[1]);
    expect(cells["FECHA ENTRADA"]).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(cells["MÓVIL"]).toBe("+34600111222");
    expect(cells["EMAIL"]).toBe("clinica@kp.es");
    expect(cells["CONTACTO WHATSAPP"]).toBe(WHATSAPP_LINK_FORMULA);
    expect(byName(header, tabs[KP_DENTAL_TAB].rows[0])["MÓVIL"]).toBe("600000001");
  });

  it("una cabecera sin columna de teléfono falla en voz alta y no escribe nada", async () => {
    const sa = await makeSaJson();
    const header = LIVE_CAMPAIGN_HEADER.filter((name) => name !== "MÓVIL");
    const tabs = campaignTabs(header, formattedCampaignRows(header, 8));
    const { calls } = dualSheets(tabs);

    await expect(
      kpDentalAdapter.persistLead(lead, { SHEET_ID_KP_DENTAL: SHEET_ID, GOOGLE_SA_JSON: sa }),
    ).rejects.toThrow(`sheets_header_mismatch:${KP_DENTAL_TAB} missing (MÓVIL | TELEFONO)`);
    noWrites(calls, tabs);
  });

  it("una fila 1 vacía falla en voz alta (502) sin adivinar ningún layout", async () => {
    const sa = await makeSaJson();
    const tabs = campaignTabs([]);
    const { calls } = dualSheets(tabs);
    const env = { SHEET_ID_KP_DENTAL: SHEET_ID, GOOGLE_SA_JSON: sa };

    await expect(kpDentalAdapter.persistLead(lead, env)).rejects.toThrow(
      `sheets_header_mismatch:${KP_DENTAL_TAB} missing (header)`,
    );
    noWrites(calls, tabs);

    // La ruta traduce el código sheets_* a 502: el fallo se ve, no se adivina.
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
      env,
      kpDentalAdapter,
    );
    expect(res.status).toBe(502);
    expect(String(res.json.error)).toContain(`sheets_header_mismatch:${KP_DENTAL_TAB}`);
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

describe("S2 · la ruta /impl sólo existe en el despliegue de KP", () => {
  const page = read("src/pages/impl.astro");

  it("se renderiza en el servidor y corta con 404 en cualquier otra clínica", () => {
    expect(page).toContain("export const prerender = false;");
    expect(page).toContain('clinic !== "kp-dental"');
    expect(page).toContain('return new Response("Not found", { status: 404 })');
  });

  it("monta el formulario de KP sobre su propio píxel", () => {
    expect(page).toContain("<FormLeadKp clinic={clinic} />");
    expect(page).toContain("pixelId={config.pixelId}");
    expect(page).toContain("getClinicConfig(clinic)");
  });
});

describe("S3 · formulario de paciente mínimo", () => {
  const form = read("src/components/FormLeadKp.astro");

  it("pide nombre y móvil obligatorios, email opcional y consentimiento", () => {
    expect(form).toMatch(/name="nombre"[\s\S]*?required/);
    expect(form).toMatch(/name="telefono"[\s\S]*?required/);
    expect(form).toContain('name="email"');
    expect(form).toContain('name="consent"');
    expect(form).toContain("type=\"checkbox\"");
  });

  it("enlaza la política de privacidad que sirve /privacidad", () => {
    expect(form).toContain('const privacyHref = "/privacidad";');
    expect(form).toContain("href={privacyHref}");
  });

  it("no añade campos de salud, texto libre ni selects de motivo", () => {
    // Lista cerrada de campos: cualquier nombre nuevo rompe este test.
    const names = [...form.matchAll(/name="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(names)).toEqual(
      new Set(["nombre", "telefono", "email", "horario", "consent", "hp"]),
    );
    expect(form.toLowerCase()).not.toContain("<textarea");
    expect(form.toLowerCase()).not.toContain("<select");
  });
});
