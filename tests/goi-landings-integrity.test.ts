/**
 * GOI landings integrity — one tab per campaign type.
 *
 * The two new landings (ESTETICA, ALINEADORES) had their leads appended to
 * LEADS_IMPLANTES and the slug was never persisted, so those leads were
 * indistinguishable from implants. These tests pin, per slug:
 *
 * - the tab the adapter reads the header from AND appends to,
 * - the append range: explicit `'TAB'!A:AD` (30 declared columns), because
 *   with the bare tab name Sheets started the write outside column A,
 * - the 30 header cells written into a brand new tab (same text and order as
 *   LEADS_IMPLANTES),
 * - the conversion contract of the flow (redirect + GOI pixel).
 *
 * Everything runs against the injected fetch seam: no test touches Google.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  GOI_SHEET_HEADER,
  GOI_SHEET_TAB_DEFAULT,
  goiAdapter,
  resetGoiFetch,
  resolveGoiTab,
  setGoiFetch,
} from "../functions/api/adapters/goi";
import type { LeadRow } from "../functions/api/adapters/base";
import { redirectFor } from "../functions/api/lead";
import { getClinicConfig, isSlugAllowed } from "../src/config/clinic";

interface RecordedCall {
  url: string;
  method: string;
  body: string | undefined;
}

const SHEET_ID = "sheet-123";
const DEFAULT_HEADER_RANGE = "'TAB'!A1:AD1";

/** 30 declared columns A..AD — the hardcoded live width of LEADS_IMPLANTES. */
const DECLARED_WIDTH = 30;

function lead(over: Partial<LeadRow> = {}): LeadRow {
  return {
    clinic: "goi",
    nombre: "Lucía Fernández",
    telefono: "+34655123456",
    email: "lucia@example.com",
    horario: "mañana",
    consent: true,
    utms: { utm_source: "meta", utm_medium: "cpc", utm_campaign: "goi-estetica" },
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

/** Injected Sheets fetch: records every call, answers token/GET/PUT/append. */
async function recordSheets(calls: RecordedCall[], liveHeader: string[] = [...GOI_SHEET_HEADER]) {
  setGoiFetch(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push({ url, method, body: typeof init?.body === "string" ? init.body : undefined });
    if (url === "https://oauth2.googleapis.com/token") {
      return Response.json({ access_token: "tok", expires_in: 3600 });
    }
    if (url.includes(":append")) return Response.json({ updates: { updatedRows: 1 } });
    if (method === "PUT") return Response.json({});
    return Response.json({ values: liveHeader.length > 0 ? [liveHeader] : [] });
  });
}

function decoded(url: string): string {
  return decodeURIComponent(url);
}

function appendCalls(calls: RecordedCall[]): RecordedCall[] {
  return calls.filter((c) => c.url.includes(":append"));
}

function headerGetUrls(calls: RecordedCall[]): string[] {
  return calls.filter((c) => (c.method ?? "GET") === "GET" && decoded(c.url).endsWith("!1:1")).map((c) => decoded(c.url));
}

function putHeaders(calls: RecordedCall[]): Array<{ range: string; values: string[][] }> {
  return calls
    .filter((c) => c.method === "PUT")
    .map((c) => ({
      range: decoded(c.url),
      values: (JSON.parse(String(c.body)) as { values: string[][] }).values,
    }));
}

describe("GOI tab routing by slug", () => {
  let sa = "";
  beforeAll(async () => {
    sa = await makeSaJson();
  });
  afterEach(() => resetGoiFetch());

  const routes: Array<[string, string | undefined, string]> = [
    ["estetica", "estetica", "LEADS_ESTETICA"],
    ["alineadores", "alineadores", "LEADS_ALINEADORES"],
    ["implantes", "implantes", GOI_SHEET_TAB_DEFAULT],
    ["undefined slug (legacy rows)", undefined, GOI_SHEET_TAB_DEFAULT],
    ["unknown slug", "campana-nueva", GOI_SHEET_TAB_DEFAULT],
    ["prototype key slug", "constructor", GOI_SHEET_TAB_DEFAULT],
  ];

  it.each(routes)("%s → appends only inside '%s' tab with an explicit A:AD range", async (_label, slug, tab) => {
    const calls: RecordedCall[] = [];
    await recordSheets(calls);
    await goiAdapter.persistLead(lead({ slug }), { SHEET_ID_GOI: SHEET_ID, GOOGLE_SA_JSON: sa });

    // Header read and append must hit the SAME routed tab.
    const reads = headerGetUrls(calls);
    expect(reads).toHaveLength(1);
    expect(reads[0]).toContain(`'${tab}'!1:1`);

    const appends = appendCalls(calls);
    expect(appends).toHaveLength(1);
    // Never the bare tab name: the declared width is the A-anchor that keeps
    // Sheets from starting the row outside column A.
    expect(decoded(appends[0].url)).toContain(`'${tab}'!A:AD:append`);
    expect(decoded(appends[0].url)).toContain(`/spreadsheets/${SHEET_ID}/values/`);
    expect(decoded(appends[0].url)).not.toContain(`'${tab}':append`);

    const row = (JSON.parse(String(appends[0].body)) as { values: string[][] }).values[0];
    expect(row).toHaveLength(DECLARED_WIDTH);
    expect(row[2]).toBe("Lucía Fernández");
    expect(row[3]).toBe("+34655123456");
  });

  it("keeps the resolved tab in one exported resolver (single source of truth)", () => {
    expect(resolveGoiTab("estetica")).toBe("LEADS_ESTETICA");
    expect(resolveGoiTab("alineadores")).toBe("LEADS_ALINEADORES");
    expect(resolveGoiTab("implantes")).toBe(GOI_SHEET_TAB_DEFAULT);
    expect(resolveGoiTab(undefined, {})).toBe(GOI_SHEET_TAB_DEFAULT);
    expect(resolveGoiTab("constructor")).toBe(GOI_SHEET_TAB_DEFAULT);
  });

  it("honours the per-tab env overrides and never lets them leak between slugs", async () => {
    expect(
      resolveGoiTab("estetica"),
    ).toBe("LEADS_ESTETICA_DEV");
    expect(
      resolveGoiTab("alineadores"),
    ).toBe("LEADS_ALINEADORES_DEV");
    // Per-tab override wins over the legacy global override for its own slug…
    expect(
      resolveGoiTab("estetica"),
    ).toBe("LEADS_ESTETICA_DEV");
    // …and the legacy global override keeps working for everything else.
    expect(resolveGoiTab("implantes")).toBe("LEADS_OTRO");
    expect(resolveGoiTab(undefined, { SHEET_TAB_GOI: "LEADS_OTRO" })).toBe("LEADS_OTRO");
    expect(
      resolveGoiTab("alineadores"),
    ).toBe("LEADS_ALINEADORES");

    const calls: RecordedCall[] = [];
    await recordSheets(calls);
    await goiAdapter.persistLead(lead({ slug: "estetica" }), {
      SHEET_ID_GOI: SHEET_ID,
      GOOGLE_SA_JSON: sa,
      SHEET_TAB_GOI: "LEADS_OTRO",
      SHEET_TAB_GOI_ESTETICA: "LEADS_ESTETICA_DEV",
    });
    expect(decoded(appendCalls(calls)[0].url)).toContain(`'LEADS_ESTETICA_DEV'!A:AD:append`);
  });
});

describe("GOI new tabs header", () => {
  let sa = "";
  beforeAll(async () => {
    sa = await makeSaJson();
  });
  afterEach(() => resetGoiFetch());

  it.each([
    ["estetica", "LEADS_ESTETICA", "'LEADS_ESTETICA'!A1:AD1"],
    ["alineadores", "LEADS_ALINEADORES", "'LEADS_ALINEADORES'!A1:AD1"],
  ])("writes the same 30 LEADS_IMPLANTES columns into a brand new '%s' tab", async (slug, tab, headerRange) => {
    const calls: RecordedCall[] = [];
    await recordSheets(calls, []); // brand new tab: row 1 is empty
    await goiAdapter.persistLead(lead({ slug }), { SHEET_ID_GOI: SHEET_ID, GOOGLE_SA_JSON: sa });

    const puts = putHeaders(calls);
    expect(puts).toHaveLength(1);
    expect(puts[0].range).toContain(headerRange);
    expect(puts[0].values).toHaveLength(1);
    const header = puts[0].values[0];
    expect(header).toHaveLength(DECLARED_WIDTH);
    expect(header).toEqual([...GOI_SHEET_HEADER]);
    // Same text/order as the live LEADS_IMPLANTES header (spot-checked ends).
    expect(header[0]).toBe("FECHA");
    expect(header[1]).toBe("HORARIO PARA LLAMAR / MOTIVO DE CONSULTA");
    expect(header[2]).toBe("NOMBRE");
    expect(header[26]).toBe("ID");
    expect(header[27]).toBe("UTM_SOURCE");
    expect(header[28]).toBe("UTM_MEDIUM");
    expect(header[29]).toBe("UTM_CAMPAIGN");
    expect(decoded(appendCalls(calls)[0].url)).toContain(`'${tab}'!A:AD:append`);
    // DEFAULT_HEADER_RANGE documents the 30th column letter used above.
    expect(DEFAULT_HEADER_RANGE).toBe(`'TAB'!A1:AD1`);
  });

  it("never rewrites row 1 of a tab that already carries the header", async () => {
    const calls: RecordedCall[] = [];
    await recordSheets(calls, [...GOI_SHEET_HEADER]);
    await goiAdapter.persistLead(lead({ slug: "estetica" }), { SHEET_ID_GOI: SHEET_ID, GOOGLE_SA_JSON: sa });
    expect(putHeaders(calls)).toHaveLength(0);
  });
});

describe("GOI landings conversion contract", () => {
  it("redirects both new landings to the shared thanks page with lead_ok=1", () => {
    expect(redirectFor("goi", undefined, "estetica", undefined)).toBe("/gracias?lead_ok=1");
    expect(redirectFor("goi", undefined, "alineadores", undefined)).toBe("/gracias?lead_ok=1");
    // The slug must stay served by GOI (its own landings).
    expect(isSlugAllowed("goi", "estetica")).toBe(true);
    expect(isSlugAllowed("goi", "alineadores")).toBe(true);
  });

  it("keeps the GOI pixel id the landings fire", () => {
    expect(getClinicConfig("goi").pixelId).toBe("1004549135289397");
  });
});
