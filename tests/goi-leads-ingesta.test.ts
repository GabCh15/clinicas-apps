/**
 * GOI `LEADS` ingesta — the consolidated tab the sheet contract already
 * declares (`CLINIC_SHEETS` → `ingestaTab: "LEADS"`) but the spreadsheet did
 * not have, so every GOI lead is duplicated there next to its campaign tab.
 *
 * Reference implementation: dentalara's raw dual-write (`DENTALARA_RAW_TAB`,
 * `DENTALARA_RAW_HEADER` with the ID first, by-ID retry safety). GOI keeps its
 * campaign tab as the source of truth and adds the ingesta as a best-effort
 * second write, because the campaign tab is what the clinic works by hand.
 *
 * Everything runs against the injected fetch seam: no test touches Google.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  GOI_PRUEBA_HEADER,
  GOI_PRUEBA_OWNED_COLUMNS,
  GOI_SHEET_HEADER,
  GOI_SHEET_TAB_ALINEADORES,
  GOI_SHEET_TAB_DEFAULT,
  GOI_SHEET_TAB_ESTETICA,
  GOI_SHEET_TAB_PRUEBA,
  goiAdapter,
  goiIngestaHeader,
  goiIngestaRawHeader,
  goiIngestaTab,
  goiLeadDetail,
  goiPhoneDisplay,
  goiPruebaCells,
  goiServiceLabel,
  goiWhatsappLink,
  leadRowToGoiIngestaValues,
  resetGoiFetch,
  resolveGoiLeadId,
  resolveGoiTab,
  setGoiFetch,
} from "../functions/api/adapters/goi";
import { requiredIngestaHeader } from "../functions/api/_lib/sheetContract";
import { newIngestaHeader } from "../functions/api/_lib/sheetAdmin";
import { clinicSheet, type ClinicSheet } from "../functions/api/_lib/sheetContract";
import type { LeadRow } from "../functions/api/adapters/base";
import type { FetchLike } from "../functions/api/adapters/sheets";
import { handleLeadRequest } from "../functions/api/lead";

const SHEET_ID = "sheet-123";
const INGESTA_APPEND_WIDTH = 12; // base canónica: ID primero, CAMPAÑA última, sin campos de landing

/**
 * Id de campaña verificado en este repositorio: `campaigns/planes/goi-alineadores.yaml`
 * ("la campaña 120250361176390097") y su nombre leído de la API viva en
 * `tests/campana-dry-run.test.ts`.
 */
const KNOWN_CAMPAIGN_ID = "120250361176390097";
const KNOWN_CAMPAIGN_LABEL = "GOI | ALINEADORES | ABO 15 | Landing | NOV2026";

function contract(): ClinicSheet {
  const entry = clinicSheet("goi");
  if (!entry) throw new Error("goi not in contract");
  return entry;
}

function lead(over: Partial<LeadRow> = {}): LeadRow {
  return {
    clinic: "goi",
    nombre: "Lucía Fernández",
    telefono: "+34655123456",
    email: "lucia@example.com",
    horario: "tarde",
    consent: true,
    utms: {
      utm_source: "meta",
      utm_medium: "cpc",
      utm_campaign: "goi-implantes",
      utm_content: "ad-1",
      utm_term: "adset-1",
    },
    ...over,
  };
}

async function makeSaJson(): Promise<string> {
  const kp = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const der = await crypto.subtle.exportKey("pkcs8", kp.privateKey);
  const b64 = Buffer.from(der).toString("base64");
  return JSON.stringify({
    client_email: "goi-test@proj.iam.gserviceaccount.com",
    private_key: `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----\n`,
  });
}

interface FakeTab {
  header: string[];
  rows: string[][];
}

interface RecordedCall {
  tab: string;
  range: string;
  method: string;
  append: boolean;
  body: unknown;
}

function columnIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** In-memory Sheets: answers token/GET/PUT/append for the tabs it is given. */
function fakeSheets(tabs: Record<string, FakeTab>, opts: { failOnTab?: string } = {}) {
  const calls: RecordedCall[] = [];
  const fetchFn: FetchLike = async (url, init) => {
    if (url === "https://oauth2.googleapis.com/token") {
      return Response.json({ access_token: "tok", expires_in: 3600 });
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
    calls.push({ tab, range, method, append, body });

    if (opts.failOnTab === tab) return new Response("upstream boom", { status: 500 });

    const sheet = tabs[tab];
    if (!sheet) return new Response("not found", { status: 404 });
    if (append) {
      const row = (body as { values: string[][] }).values[0];
      sheet.rows.push(row);
      return Response.json({ updates: { updatedRange: `'${tab}'!A${sheet.rows.length + 1}` } });
    }
    if (method === "PUT") {
      sheet.header = (body as { values: string[][] }).values[0];
      return Response.json({});
    }
    if (/^[A-Z]+:[A-Z]+$/.test(range)) {
      const index = columnIndex(range.split(":")[0]);
      // Like the real API: the column range includes row 1 (the header).
      return Response.json({
        values: [[sheet.header[index] ?? ""], ...sheet.rows.map((row) => [row[index] ?? ""])],
      });
    }
    return Response.json({ values: sheet.header.length > 0 ? [sheet.header] : [] });
  };
  return { calls, fetchFn };
}

function appends(calls: RecordedCall[], tab: string): RecordedCall[] {
  return calls.filter((call) => call.append && call.tab === tab);
}

function rowOf(call: RecordedCall): string[] {
  return (call.body as { values: string[][] }).values[0];
}

function byName(header: string[], row: string[]): Record<string, string> {
  return Object.fromEntries(header.map((name, i) => [name, row[i] ?? ""]));
}

function liveTabs(): Record<string, FakeTab> {
  return {
    [GOI_SHEET_TAB_DEFAULT]: { header: [...GOI_SHEET_HEADER], rows: [] },
    [GOI_SHEET_TAB_ESTETICA]: { header: [...GOI_SHEET_HEADER], rows: [] },
    [GOI_SHEET_TAB_ALINEADORES]: { header: [...GOI_SHEET_HEADER], rows: [] },
    [goiIngestaTab()]: { header: [...goiIngestaHeader()], rows: [] },
    [GOI_SHEET_TAB_PRUEBA]: { header: [...GOI_PRUEBA_HEADER], rows: [] },
  };
}

describe("GOI ingesta LEADS contract", () => {
  it("takes the tab name and the header from the sheet contract, not from a local literal", () => {
    expect(goiIngestaTab()).toBe("LEADS");
    expect(goiIngestaTab()).toBe(contract().ingestaTab);
    // La ingesta es la base canónica: 12 columnas, sin campos de landing.
    expect(goiIngestaHeader()).toEqual(requiredIngestaHeader());
    // The attribution columns that tell the landings apart must be declared.
    expect(goiIngestaHeader()).toEqual(
      expect.arrayContaining(["SLUG", "UTM_SOURCE", "UTM_MEDIUM", "UTM_CAMPAIGN", "UTM_CONTENT", "UTM_TERM"]),
    );
  });

  it("puts the lead ID first in the raw ingesta row, like dentalara's LEADS", () => {
    const raw = goiIngestaRawHeader();
    expect(raw[0]).toBe("ID");
    expect([...raw].sort()).toEqual([...goiIngestaHeader()].sort());

    const values = leadRowToGoiIngestaValues(lead({ slug: "implantes" }), "2026-10-18T10:00:00.000Z");
    expect(values).toHaveLength(raw.length);
    expect(values[0]).toBe(resolveGoiLeadId(lead({ slug: "implantes" })));
    expect(values[1]).toBe("2026-10-18T10:00:00.000Z");
  });

  it("never emits a blank ID for the ingesta row", () => {
    const values = leadRowToGoiIngestaValues(lead());
    expect(values[0]).toMatch(/^goi-[0-9a-f]{16}$/);
  });

  it("puts the readable campaign name in `CAMPAÑA`, and the raw id when it is unknown", () => {
    const raw = goiIngestaRawHeader();

    // Id verificado: nombre legible al final, id crudo intacto en su columna.
    const conocido = leadRowToGoiIngestaValues(
      lead({ utms: { utm_source: "meta", utm_campaign: KNOWN_CAMPAIGN_ID } }),
      "2026-10-18T10:00:00.000Z",
    );
    expect(conocido).toHaveLength(raw.length);
    expect(conocido[raw.indexOf("UTM_CAMPAIGN")]).toBe(KNOWN_CAMPAIGN_ID);
    expect(conocido[raw.indexOf("CAMPAÑA")]).toBe(KNOWN_CAMPAIGN_LABEL);

    // Id que nadie puede verificar: la celda muestra el id crudo, nunca vacía.
    const desconocido = leadRowToGoiIngestaValues(
      lead({ utms: { utm_source: "meta", utm_campaign: "goi-alineadores" } }),
    );
    expect(desconocido).toHaveLength(raw.length);
    expect(desconocido[raw.indexOf("UTM_CAMPAIGN")]).toBe("goi-alineadores");
    expect(desconocido[raw.indexOf("CAMPAÑA")]).toBe("goi-alineadores");

    // Sin campaña no hay nombre ni id que enseñar: ambas celdas quedan vacías.
    const sinCampana = leadRowToGoiIngestaValues(lead({ utms: { utm_source: "meta" } }));
    expect(sinCampana).toHaveLength(raw.length);
    expect(sinCampana[raw.indexOf("CAMPAÑA")]).toBe("");
  });
});

describe("GOI dual-write: campaign tab + ingesta LEADS", () => {
  afterEach(() => {
    resetGoiFetch();
    vi.restoreAllMocks();
  });

  it("writes a GOI lead to its campaign tab AND to the ingesta LEADS tab", async () => {
    const sa = await makeSaJson();
    const tabs = liveTabs();
    const { calls, fetchFn } = fakeSheets(tabs);
    setGoiFetch(fetchFn);

    await goiAdapter.persistLead(lead({ slug: "implantes" }), { SHEET_ID_GOI: SHEET_ID, GOOGLE_SA_JSON: sa });

    const campaign = appends(calls, GOI_SHEET_TAB_DEFAULT);
    const ingesta = appends(calls, "LEADS");
    expect(campaign).toHaveLength(1);
    expect(ingesta).toHaveLength(1);
    expect(rowOf(campaign[0])).toHaveLength(GOI_SHEET_HEADER.length);

    const ingestaRow = rowOf(ingesta[0]);
    expect(ingestaRow).toHaveLength(INGESTA_APPEND_WIDTH);
    const cell = byName(goiIngestaHeader(), ingestaRow);
    expect(cell["NOMBRE"]).toBe("Lucía Fernández");
    expect(cell["MÓVIL"]).toBe("+34655123456");
    expect(cell["ID"]).toBe(resolveGoiLeadId(lead({ slug: "implantes" })));
  });

  it("materialises the contract header in an empty ingesta tab (same names, same order)", async () => {
    const sa = await makeSaJson();
    const tabs = liveTabs();
    tabs["LEADS"].header = [];
    const { calls, fetchFn } = fakeSheets(tabs);
    setGoiFetch(fetchFn);

    await goiAdapter.persistLead(lead(), { SHEET_ID_GOI: SHEET_ID, GOOGLE_SA_JSON: sa });

    const headerPut = calls.find((call) => call.method === "PUT" && call.tab === "LEADS");
    expect(headerPut).toBeDefined();
    expect((headerPut!.body as { values: string[][] }).values[0]).toEqual([...goiIngestaHeader()]);
    expect(appends(calls, "LEADS")).toHaveLength(1);
  });

  it("records the landing slug and every UTM in the ingesta row, so landings are distinguishable", async () => {
    const sa = await makeSaJson();
    const tabs = liveTabs();
    const { calls, fetchFn } = fakeSheets(tabs);
    setGoiFetch(fetchFn);

    const env = { SHEET_ID_GOI: SHEET_ID, GOOGLE_SA_JSON: sa };
    await goiAdapter.persistLead(lead({ slug: "estetica", horario: "manana" }), env);
    await goiAdapter.persistLead(
      lead({
        slug: "alineadores",
        telefono: "+34655000000",
        utms: { utm_source: "google", utm_medium: "cpc", utm_campaign: "goi-alineadores" },
      }),
      env,
    );

    const rows = appends(calls, "LEADS").map((call) => byName(goiIngestaHeader(), rowOf(call)));
    expect(rows).toHaveLength(2);
    expect(rows[0]["SLUG"]).toBe("estetica");
    expect(rows[1]["SLUG"]).toBe("alineadores");
    // The campaign/medium/source no longer collapse into "implantes".
    expect(rows.map((row) => row["UTM_CAMPAIGN"])).toEqual(["goi-implantes", "goi-alineadores"]);
    // `CAMPAÑA` va con el id crudo cuando el id no está verificado en el repo
    // (nunca una celda vacía), y el nombre legible cuando sí lo está.
    expect(rows.map((row) => row["CAMPAÑA"])).toEqual(["goi-implantes", "goi-alineadores"]);
    expect(rows[1]["UTM_SOURCE"]).toBe("google");
    // El motivo y el niño son la vista de la clínica: NO viajan a LEADS.
    expect(rows[0]["HORARIO PARA LLAMAR / MOTIVO DE CONSULTA"]).toBeUndefined();
    expect(rows[0]["ID"]).not.toBe(rows[1]["ID"]);
  });

  it("does not fail the request nor lose the campaign row when the ingesta append fails", async () => {
    const sa = await makeSaJson();
    const tabs = liveTabs();
    const { calls, fetchFn } = fakeSheets(tabs, { failOnTab: "LEADS" });
    setGoiFetch(fetchFn);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const res = await handleLeadRequest(
      { clinic: "goi", slug: "implantes", nombre: "Lucía", telefono: "655123456", email: "", horario: "tarde", consent: true, utms: {} },
      { SHEET_ID_GOI: SHEET_ID, GOOGLE_SA_JSON: sa },
      goiAdapter,
    );

    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, redirect: "/gracias?lead_ok=1" });
    expect(appends(calls, GOI_SHEET_TAB_DEFAULT)).toHaveLength(1);
    expect(tabs[GOI_SHEET_TAB_DEFAULT].rows).toHaveLength(1);
    expect(appends(calls, "LEADS")).toHaveLength(0);
    expect(warn.mock.calls.some((args) => String(args[0]).includes("goi_leads_ingesta_error"))).toBe(true);
  });

  it("does not duplicate the ingesta row when the same lead is retried", async () => {
    const sa = await makeSaJson();
    const tabs = liveTabs();
    const { calls, fetchFn } = fakeSheets(tabs);
    setGoiFetch(fetchFn);

    const env = { SHEET_ID_GOI: SHEET_ID, GOOGLE_SA_JSON: sa };
    await goiAdapter.persistLead(lead({ slug: "estetica" }), env);
    await goiAdapter.persistLead(lead({ slug: "estetica" }), env);

    // The deterministic lead id is the retry key: one ingesta row, two campaign rows.
    expect(appends(calls, "LEADS")).toHaveLength(1);
    expect(tabs["LEADS"].rows).toHaveLength(1);
    // The estetica slug queues in its own campaign tab now, so that is where the
    // two retried rows land.
    expect(appends(calls, GOI_SHEET_TAB_ESTETICA)).toHaveLength(2);
    expect(appends(calls, GOI_SHEET_TAB_DEFAULT)).toHaveLength(0);
  });

  it("keeps the campaign tab row untouched: 30 declared columns in the live order", async () => {
    const sa = await makeSaJson();
    const tabs = liveTabs();
    const { calls, fetchFn } = fakeSheets(tabs);
    setGoiFetch(fetchFn);

    await goiAdapter.persistLead(lead({ slug: "implantes" }), { SHEET_ID_GOI: SHEET_ID, GOOGLE_SA_JSON: sa });

    const row = rowOf(appends(calls, GOI_SHEET_TAB_DEFAULT)[0]);
    expect(row).toHaveLength(30);
    expect(row[0]).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(row[1]).toBe("tarde");
    expect(row[2]).toBe("Lucía Fernández");
    expect(row[3]).toBe("+34655123456");
    expect(row[26]).toMatch(/^goi-[0-9a-f]{16}$/);
    expect(row.slice(27)).toEqual(["meta", "cpc", "goi-implantes"]);
  });

  it("keeps the peques path: kid in the campaign motive column and in the ingesta kid column", async () => {
    const sa = await makeSaJson();
    const tabs = liveTabs();
    const { calls, fetchFn } = fakeSheets(tabs);
    setGoiFetch(fetchFn);

    await goiAdapter.persistLead(lead({ slug: "peques", hijo: "Marta, 9 años", horario: undefined }), {
      SHEET_ID_GOI: SHEET_ID,
      GOOGLE_SA_JSON: sa,
    });

    expect(rowOf(appends(calls, GOI_SHEET_TAB_DEFAULT)[0])[1]).toBe("Marta, 9 años");
    const ingestaCell = byName(goiIngestaHeader(), rowOf(appends(calls, "LEADS")[0]));
    // En LEADS manda el dato técnico: el niño queda en la pestaña de campaña.
    expect(ingestaCell["NOMBRE Y EDAD DEL NIÑO"]).toBeUndefined();
    expect(ingestaCell["SLUG"]).toBe("peques");
  });
});

/**
 * One tab per campaign type: the estetica and alineadores landings own their
 * queue, so their leads stop queuing in LEADS_IMPLANTES. The consolidated
 * `LEADS` dual-write keeps receiving every lead, whatever tab it queued in.
 */
describe("GOI campaign tab routing by slug", () => {
  afterEach(() => {
    resetGoiFetch();
    vi.restoreAllMocks();
  });

  it("routes estetica to LEADS_ESTETICA and still writes the consolidated LEADS", async () => {
    const sa = await makeSaJson();
    const tabs = liveTabs();
    const { calls, fetchFn } = fakeSheets(tabs);
    setGoiFetch(fetchFn);

    await goiAdapter.persistLead(lead({ slug: "estetica" }), { SHEET_ID_GOI: SHEET_ID, GOOGLE_SA_JSON: sa });

    const campaign = appends(calls, GOI_SHEET_TAB_ESTETICA);
    expect(campaign).toHaveLength(1);
    expect(appends(calls, GOI_SHEET_TAB_DEFAULT)).toHaveLength(0);
    expect(appends(calls, GOI_SHEET_TAB_ALINEADORES)).toHaveLength(0);
    // Explicit `'TAB'!A:AD` scope: the bare tab name let Sheets start the row
    // outside column A.
    expect(campaign[0].range).toBe("A:AD");
    expect(tabs[GOI_SHEET_TAB_ESTETICA].rows).toHaveLength(1);
    expect(tabs[GOI_SHEET_TAB_DEFAULT].rows).toHaveLength(0);

    const leadId = resolveGoiLeadId(lead({ slug: "estetica" }));
    const campaignRow = rowOf(campaign[0]);
    expect(campaignRow).toHaveLength(GOI_SHEET_HEADER.length);
    expect(byName(GOI_SHEET_HEADER, campaignRow)["ID"]).toBe(leadId);

    // The same lead also reaches the consolidated ingesta.
    const ingesta = appends(calls, "LEADS");
    expect(ingesta).toHaveLength(1);
    expect(byName(goiIngestaHeader(), rowOf(ingesta[0]))["ID"]).toBe(leadId);
    expect(byName(goiIngestaHeader(), rowOf(ingesta[0]))["SLUG"]).toBe("estetica");
  });

  it("routes alineadores to the same campaign tab as estetica and still writes the consolidated LEADS", async () => {
    const sa = await makeSaJson();
    const tabs = liveTabs();
    const { calls, fetchFn } = fakeSheets(tabs);
    setGoiFetch(fetchFn);

    await goiAdapter.persistLead(lead({ slug: "alineadores" }), { SHEET_ID_GOI: SHEET_ID, GOOGLE_SA_JSON: sa });

    // Alineadores is one more aesthetics campaign for the clinic: one work queue.
    const campaign = appends(calls, GOI_SHEET_TAB_ESTETICA);
    expect(campaign).toHaveLength(1);
    expect(campaign[0].range).toBe("A:AD");
    expect(appends(calls, GOI_SHEET_TAB_DEFAULT)).toHaveLength(0);
    expect(appends(calls, GOI_SHEET_TAB_ALINEADORES)).toHaveLength(0);
    expect(tabs[GOI_SHEET_TAB_ESTETICA].rows).toHaveLength(1);

    const leadId = resolveGoiLeadId(lead({ slug: "alineadores" }));
    expect(byName(GOI_SHEET_HEADER, rowOf(campaign[0]))["ID"]).toBe(leadId);
    const ingesta = byName(goiIngestaHeader(), rowOf(appends(calls, "LEADS")[0]));
    expect(ingesta["ID"]).toBe(leadId);
    expect(ingesta["SLUG"]).toBe("alineadores");
  });

  it.each([
    ["an unknown slug", "campana-nueva"],
    ["a missing slug", undefined],
    ["a prototype key slug", "constructor"],
  ])("never drops the lead: %s falls back to LEADS_IMPLANTES plus LEADS", async (_label, slug) => {
    const sa = await makeSaJson();
    const tabs = liveTabs();
    const { calls, fetchFn } = fakeSheets(tabs);
    setGoiFetch(fetchFn);

    await goiAdapter.persistLead(lead({ slug }), { SHEET_ID_GOI: SHEET_ID, GOOGLE_SA_JSON: sa });

    expect(appends(calls, GOI_SHEET_TAB_DEFAULT)).toHaveLength(1);
    expect(tabs[GOI_SHEET_TAB_DEFAULT].rows).toHaveLength(1);
    expect(appends(calls, GOI_SHEET_TAB_ESTETICA)).toHaveLength(0);
    expect(appends(calls, GOI_SHEET_TAB_ALINEADORES)).toHaveLength(0);
    expect(appends(calls, "LEADS")).toHaveLength(1);
  });

  it("el código decide la pestaña: ninguna variable de entorno puede redirigirla", () => {
    expect(resolveGoiTab("estetica")).toBe(GOI_SHEET_TAB_ESTETICA);
    // Alineadores comparte la cola de estética: mismo tab destino.
    expect(resolveGoiTab("alineadores")).toBe(GOI_SHEET_TAB_ESTETICA);
    // Cualquier otro slug (o ninguno) cae en la pestaña de implantes, para que
    // un slug inesperado nunca pierda el lead.
    expect(resolveGoiTab("implantes")).toBe(GOI_SHEET_TAB_DEFAULT);
    expect(resolveGoiTab(undefined)).toBe(GOI_SHEET_TAB_DEFAULT);
  });

  it("escribe en la pestaña de la campaña y el consolidado LEADS sigue recibiendo el lead", async () => {
    const sa = await makeSaJson();
    const tabs = liveTabs();
    const { calls, fetchFn } = fakeSheets(tabs);
    setGoiFetch(fetchFn);

    // Las variables de pestaña apuntan a otro lado a propósito: se ignoran.
    await goiAdapter.persistLead(lead({ slug: "estetica" }), {
      SHEET_ID_GOI: SHEET_ID,
      GOOGLE_SA_JSON: sa,
      SHEET_TAB_GOI: "LEADS_OTRO",
      SHEET_TAB_GOI_ESTETICA: "LEADS_ESTETICA_DEV",
    });

    expect(appends(calls, GOI_SHEET_TAB_ESTETICA)).toHaveLength(1);
    expect(appends(calls, "LEADS_ESTETICA_DEV")).toHaveLength(0);
    expect(appends(calls, "LEADS")).toHaveLength(1);
  });
});

/**
 * `LEADS_PRUEBA`: the clinic's readable working tab, measured live with a
 * 35-column header (A..AI). The app fills only the columns it owns, in readable
 * form, and reads the live row 1 to place every value BY NAME. `LEADS` keeps
 * receiving the same row as the safety net, and a failure here is logged, never
 * lost in silence.
 */
describe("GOI readable working tab LEADS_PRUEBA", () => {
  afterEach(() => {
    resetGoiFetch();
    vi.restoreAllMocks();
  });

  it("writes the campaign tab, LEADS and LEADS_PRUEBA: one header read plus one append for the new tab", async () => {
    const sa = await makeSaJson();
    const tabs = liveTabs();
    const { calls, fetchFn } = fakeSheets(tabs);
    setGoiFetch(fetchFn);

    await goiAdapter.persistLead(lead({ slug: "implantes" }), { SHEET_ID_GOI: SHEET_ID, GOOGLE_SA_JSON: sa });

    // Budget: the header is read ONCE (row 1, no data scan) and reused for the
    // append. Two requests, never more.
    const pruebaCalls = calls.filter((call) => call.tab === GOI_SHEET_TAB_PRUEBA);
    expect(pruebaCalls).toHaveLength(2);
    expect(pruebaCalls[0].method).toBe("GET");
    expect(pruebaCalls[0].range).toBe("1:1");
    const prueba = appends(calls, GOI_SHEET_TAB_PRUEBA);
    expect(prueba).toHaveLength(1);
    // Explicit `'TAB'!A:AI` scope: the append cannot start outside column A.
    expect(prueba[0].range).toBe("A:AI");
    expect(rowOf(prueba[0])).toHaveLength(GOI_PRUEBA_HEADER.length);
    expect(tabs[GOI_SHEET_TAB_PRUEBA].rows).toHaveLength(1);

    // The existing writes are untouched: campaign tab + LEADS safety net.
    expect(appends(calls, GOI_SHEET_TAB_DEFAULT)).toHaveLength(1);
    expect(appends(calls, "LEADS")).toHaveLength(1);

    // Cost of one lead, in `values` requests: 2 campaign tab + 3 LEADS (header,
    // by-ID retry check, append) + 2 LEADS_PRUEBA, plus the single token call the
    // fake does not record. No read goes above one row here.
    expect(calls).toHaveLength(7);
    expect(calls.filter((call) => call.tab === "LEADS")).toHaveLength(3);
  });

  it("maps every value by column NAME, never by position", async () => {
    const sa = await makeSaJson();
    const tabs = liveTabs();
    // The clinic reordered the columns and keeps a duplicated NOMBRE block on
    // the right (house rule: the first occurrence from the left wins).
    const shuffled = [
      "ESTADO",
      "ID",
      "CAMPAÑA",
      "FECHA",
      "NOMBRE",
      "TELEFONO",
      "EMAIL",
      "QUÉ PIDE",
      "DETALLE",
      "ENLACE WHATSAPP",
      "SLUG",
      "UTM_SOURCE",
      "UTM_MEDIUM",
      "UTM_CAMPAIGN",
      "UTM_CONTENT",
      "UTM_TERM",
      "NOMBRE",
    ];
    tabs[GOI_SHEET_TAB_PRUEBA].header = shuffled;
    const { calls, fetchFn } = fakeSheets(tabs);
    setGoiFetch(fetchFn);

    await goiAdapter.persistLead(lead({ slug: "implantes" }), { SHEET_ID_GOI: SHEET_ID, GOOGLE_SA_JSON: sa });

    const row = rowOf(appends(calls, GOI_SHEET_TAB_PRUEBA)[0]);
    expect(row).toHaveLength(shuffled.length);
    // First occurrence of each name, from the left: the duplicate NOMBRE block
    // on the right can never take the value.
    const at = (name: string): string => row[shuffled.indexOf(name)];
    expect(at("NOMBRE")).toBe("Lucía Fernández");
    expect(at("TELEFONO")).toBe("'+34 655 123 456");
    expect(at("EMAIL")).toBe("lucia@example.com");
    expect(at("QUÉ PIDE")).toBe("Implantes");
    expect(at("CAMPAÑA")).toBe("goi-implantes");
    expect(at("ESTADO")).toBe("NUEVO");
    expect(at("ENLACE WHATSAPP")).toBe('=HYPERLINK("https://wa.me/34655123456";"ENLACE WHATSAPP")');
    expect(at("ID")).toBe(resolveGoiLeadId(lead({ slug: "implantes" })));
    expect(at("SLUG")).toBe("implantes");
    expect(at("UTM_SOURCE")).toBe("meta");
    expect(at("UTM_MEDIUM")).toBe("cpc");
    expect(at("UTM_CAMPAIGN")).toBe("goi-implantes");
    expect(at("UTM_CONTENT")).toBe("ad-1");
    expect(at("UTM_TERM")).toBe("adset-1");
    expect(at("DETALLE")).toBe("Horario: Tarde");
    // The duplicate NOMBRE block on the right stays empty: one value, one cell.
    expect(row[16]).toBe("");
  });

  it("fills the readable values a clinic reads on arrival", async () => {
    const cells = goiPruebaCells(
      lead({ slug: "peques", hijo: "Marta, 9 años", horario: undefined, cuota_mensual: "150-400", nomina: "si" }),
      "2026-01-15T09:05:00.000Z",
    );
    // Text `dd/mm/yyyy hh:mm` in Madrid time (UTC+1 in January), not ISO.
    expect(cells["FECHA"]).toBe("15/01/2026 10:05");
    expect(cells["NOMBRE"]).toBe("Lucía Fernández");
    expect(cells["TELEFONO"]).toBe("'+34 655 123 456");
    expect(cells["EMAIL"]).toBe("lucia@example.com");
    expect(cells["QUÉ PIDE"]).toBe("Peques");
    expect(cells["DETALLE"]).toBe("Peque: Marta, 9 años · Cuota: 150-400 €/mes · Nómina: sí");
    expect(cells["ENLACE WHATSAPP"]).toBe('=HYPERLINK("https://wa.me/34655123456";"ENLACE WHATSAPP")');
    expect(cells["ESTADO"]).toBe("NUEVO");
  });

  it("QUÉ PIDE is the readable service of the slug, and the raw slug for a landing nobody declared", () => {
    expect(goiServiceLabel("peques")).toBe("Peques");
    expect(goiServiceLabel("estetica")).toBe("Estética dental");
    expect(goiServiceLabel("alineadores")).toBe("Alineadores");
    expect(goiServiceLabel("navidad")).toBe("Navidad");
    expect(goiServiceLabel("implantes")).toBe("Implantes");
    // Never a blank cell that reads as "no service": the slug stays visible.
    expect(goiServiceLabel("campana-nueva")).toBe("campana-nueva");
    expect(goiServiceLabel(undefined)).toBe("");
  });

  it("DETALLE is readable text built from the landing's extra fields, and empty when there are none", () => {
    // No extra field at all → empty cell, never a JSON blob nor "{}".
    expect(goiLeadDetail(lead({ horario: undefined }))).toBe("");
    expect(goiLeadDetail(lead({ horario: "manana" }))).toBe("Horario: Mañana");
    expect(goiLeadDetail(lead({ horario: undefined, consulta: "Estética dental" }))).toBe(
      "Motivo: Estética dental",
    );
    expect(
      goiLeadDetail(lead({ horario: undefined, cuota_mensual: "mas-400", nomina: "no", forma_pago: "mensualidades" })),
    ).toBe("Cuota: más de 400 €/mes · Nómina: no · Forma de pago: Mensualidades");
    // An unknown option keeps the raw value: nothing is dropped.
    expect(goiLeadDetail(lead({ horario: undefined, nomina: "quizas" }))).toBe("Nómina: quizas");
    for (const value of [goiLeadDetail(lead()), goiLeadDetail(lead({ horario: undefined }))]) {
      expect(value).not.toContain("{");
    }
  });

  it("formats the phone and builds the WhatsApp link from it", () => {
    expect(goiPhoneDisplay("+34655123456")).toBe("+34 655 123 456");
    expect(goiPhoneDisplay("655123456")).toBe("+34 655 123 456");
    expect(goiPhoneDisplay("+34 655-123-456")).toBe("+34 655 123 456");
    // A number that is not Spanish is written as it came: the app invents nothing.
    expect(goiPhoneDisplay("+33655123456")).toBe("+33655123456");
    expect(goiPhoneDisplay("")).toBe("");
    expect(goiWhatsappLink("655123456")).toBe("https://wa.me/34655123456");
    expect(goiWhatsappLink("+34655123456")).toBe("https://wa.me/34655123456");
    expect(goiWhatsappLink("")).toBe("");
  });

  it("records the technical values as today and leaves the clinic's own columns empty", async () => {
    const sa = await makeSaJson();
    const tabs = liveTabs();
    const { calls, fetchFn } = fakeSheets(tabs);
    setGoiFetch(fetchFn);

    await goiAdapter.persistLead(
      lead({ slug: "alineadores", utms: { utm_source: "meta", utm_medium: "cpc", utm_campaign: KNOWN_CAMPAIGN_ID } }),
      { SHEET_ID_GOI: SHEET_ID, GOOGLE_SA_JSON: sa },
    );

    const cell = byName(GOI_PRUEBA_HEADER, rowOf(appends(calls, GOI_SHEET_TAB_PRUEBA)[0]));
    expect(cell["QUÉ PIDE"]).toBe("Alineadores");
    // Readable name in CAMPAÑA, raw id in UTM_CAMPAIGN: both, none replacing the other.
    expect(cell["CAMPAÑA"]).toBe(KNOWN_CAMPAIGN_LABEL);
    expect(cell["UTM_CAMPAIGN"]).toBe(KNOWN_CAMPAIGN_ID);
    expect(cell["ESTADO"]).toBe("NUEVO");
    expect(cell["FECHA"]).toMatch(/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);
    // The app claims no column of the clinic: attempts, WhatsApp sent, dates,
    // reminders, results, budgets and notes stay empty for the team to fill.
    for (const name of [
      "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
      "INTENTO DE CONTACTO #1",
      "INTENTO DE CONTACTO #2",
      "INTENTO DE CONTACTO #3",
      "INTENTO DE CONTACTO #4",
      "ENVIO WHATSAPP",
      "FECHA CITA",
      "¿AGENDADO?",
      "RECORDATORIO DE ASISTENCIA 1",
      "RECORDATORIO DE ASISTENCIA 2",
      "¿ACUDIÓ?",
      "¿COMPRÓ?",
      "¿COMPRÓ MÁS?",
      "OBSERVACIONES",
      "PRESUPUESTO (€)",
      "ACEPTADO (€)",
      "FACTURACIÓN (€)",
      "OBSERVACIONES POST PRESUPUESTO",
      "ACTUALIZACIÓN SEMANAL",
    ]) {
      expect(cell[name]).toBe("");
    }
  });

  it("does not drop the row silently when the live header misses a column", async () => {
    const sa = await makeSaJson();
    const tabs = liveTabs();
    tabs[GOI_SHEET_TAB_PRUEBA].header = GOI_PRUEBA_HEADER.filter((name) => name !== "DETALLE");
    const { calls, fetchFn } = fakeSheets(tabs);
    setGoiFetch(fetchFn);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const res = await handleLeadRequest(
      { clinic: "goi", slug: "implantes", nombre: "Lucía", telefono: "655123456", email: "", horario: "tarde", consent: true, utms: {} },
      { SHEET_ID_GOI: SHEET_ID, GOOGLE_SA_JSON: sa },
      goiAdapter,
    );

    // Nothing half-written in the clinic's tab...
    expect(res.status).toBe(200);
    expect(appends(calls, GOI_SHEET_TAB_PRUEBA)).toHaveLength(0);
    expect(tabs[GOI_SHEET_TAB_PRUEBA].rows).toHaveLength(0);
    // ...the safety net still has the lead, and the error names the column.
    expect(appends(calls, "LEADS")).toHaveLength(1);
    expect(appends(calls, GOI_SHEET_TAB_DEFAULT)).toHaveLength(1);
    const logged = warn.mock.calls.find((args) => String(args[0]).includes("goi_leads_prueba_error"));
    expect(logged).toBeDefined();
    expect(String(logged![1])).toContain("DETALLE");
  });

  it("never fails the request when the working tab is not there", async () => {
    const sa = await makeSaJson();
    const tabs = liveTabs();
    delete tabs[GOI_SHEET_TAB_PRUEBA];
    const { calls, fetchFn } = fakeSheets(tabs);
    setGoiFetch(fetchFn);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const res = await handleLeadRequest(
      { clinic: "goi", slug: "implantes", nombre: "Lucía", telefono: "655123456", email: "", horario: "tarde", consent: true, utms: {} },
      { SHEET_ID_GOI: SHEET_ID, GOOGLE_SA_JSON: sa },
      goiAdapter,
    );

    expect(res.status).toBe(200);
    expect(appends(calls, "LEADS")).toHaveLength(1);
    expect(warn.mock.calls.some((args) => String(args[0]).includes("goi_leads_prueba_error"))).toBe(true);
  });

  it("declares every app-owned column, and all of them exist in the live header", () => {
    expect(GOI_PRUEBA_OWNED_COLUMNS.length).toBeGreaterThan(0);
    for (const name of GOI_PRUEBA_OWNED_COLUMNS) {
      expect(GOI_PRUEBA_HEADER).toContain(name);
    }
  });
});
