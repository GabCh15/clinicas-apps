import { describe, expect, it, beforeEach } from "vitest";
import {
  appendDentalaraRowWithFormat,
  buildDentalaraCellFormat,
  clearAccessTokenCache,
  clearDentalaraSheetGidCache,
  dentalaraValuesToCellData,
  resetSheetsFetch,
  resolveDentalaraSheetGid,
  setSheetsFetch,
  updateDentalaraRowWithFormat,
} from "../functions/api/adapters/sheets";
import {
  DENTALARA_RAW_HEADER,
  DENTALARA_SHEET_ID_DEFAULT,
  DENTALARA_TAB_COMERCIAL,
  DENTALARA_TAB_TCAE,
  dentalaraAdapter,
} from "../functions/api/adapters/dentalara";

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status });
}

async function ephemeralSaJson(): Promise<string> {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  let bin = "";
  for (const b of der) bin += String.fromCharCode(b);
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(bin)}\n-----END PRIVATE KEY-----\n`;
  return JSON.stringify({ client_email: "test@test.iam.gserviceaccount.com", private_key: pem });
}

function gidMetadata(tab: string, gid: number): unknown {
  return { sheets: [{ properties: { sheetId: gid, title: tab } }] };
}

function paso1Tcae() {
  return {
    nombre: "Prueba Borrar",
    telefono: "612345678",
    email: "p@example.com",
    consent: true,
    clinic: "dentalara",
    utms: {},
    slug: "reclutamiento-tcae",
    step: 1,
  } as never;
}

/**
 * SOLUCIÓN al batch anterior (formato diferido a waitUntil que en prod
 * NO se aplica nunca): UN solo `spreadsheets.batchUpdate` por escritura,
 * con valores Y formato juntos — cero llamadas extra, formato "a la
 * primera". Sin tarea diferida, sin GET de patrón en caliente.
 */
describe("escritura dentalara en un único batchUpdate (valores+formato)", () => {
  beforeEach(() => {
    resetSheetsFetch();
    clearAccessTokenCache();
    clearDentalaraSheetGidCache();
  });

  it("dentalaraValuesToCellData: mapea valores a CellData con formato embebido", () => {
    const cells = dentalaraValuesToCellData(["a", "", "c"]);
    expect(cells).toHaveLength(3);
    expect(cells[0].userEnteredValue).toEqual({ stringValue: "a" });
    expect(cells[1].userEnteredValue).toEqual({ stringValue: "" });
    const fmt = cells[0].userEnteredFormat as Record<string, unknown>;
    expect(fmt.wrapStrategy).toBe("WRAP");
    expect(fmt.verticalAlignment).toBe("MIDDLE");
    expect(fmt.horizontalAlignment).toBe("LEFT");
  });

  it("buildDentalaraCellFormat: fondo blanco, texto oscuro, fuente 10-11pt (triangulación)", () => {
    const fmt = buildDentalaraCellFormat() as {
      backgroundColor: Record<string, number>;
      textFormat: { fontSize: number; foregroundColor: Record<string, number> };
    };
    expect(fmt.backgroundColor).toEqual({ red: 1, green: 1, blue: 1 });
    expect(fmt.textFormat.fontSize).toBeGreaterThanOrEqual(10);
    expect(fmt.textFormat.fontSize).toBeLessThanOrEqual(11);
    // Texto oscuro: canal rojo bajo (no fondo negro con texto invisible).
    expect(fmt.textFormat.foregroundColor.red).toBeLessThan(0.5);
  });

  it("paso 1: UN batchUpdate con appendCells (10 celdas + formato), sin values.append ni GET patrón", async () => {
    const saJson = await ephemeralSaJson();
    // Pre-warm del gid: en caliente, cero llamadas extra.
    await resolveDentalaraSheetGid({
      fetchFn: async () => jsonResponse(gidMetadata(DENTALARA_TAB_TCAE, 7)),
      accessToken: "tok",
      sheetId: DENTALARA_SHEET_ID_DEFAULT,
      tab: DENTALARA_TAB_TCAE,
    });
    const seen: Array<{ url: string; method: string; body: unknown }> = [];
    setSheetsFetch(async (url: string, init?: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token") return jsonResponse({ access_token: "tok" });
      seen.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
      return jsonResponse({});
    });
    const res = await dentalaraAdapter.persistLead(paso1Tcae(), { GOOGLE_SA_JSON: saJson });
    expect(res).toBeUndefined();
    // RRHH: UN batchUpdate con appendCells (10 celdas + formato), sin values.append.
    const batchOnly = seen.filter((s) => s.url.includes(":batchUpdate"));
    expect(batchOnly).toHaveLength(1);
    expect(batchOnly[0].url).toContain(":batchUpdate");
    expect(batchOnly[0].method).toBe("POST");
    const body = batchOnly[0].body as {
      requests: Array<{ appendCells: { sheetId: number; rows: Array<{ values: unknown[] }>; fields: string } }>;
    };
    expect(body.requests).toHaveLength(1);
    expect(body.requests[0].appendCells.sheetId).toBe(7);
    expect(body.requests[0].appendCells.rows).toHaveLength(1);
    // N=10 exacto por tab.
    expect(body.requests[0].appendCells.rows[0].values).toHaveLength(10);
    expect(body.requests[0].appendCells.fields).toContain("userEnteredValue");
    expect(body.requests[0].appendCells.fields).toContain("userEnteredFormat");
    // Dual-write paso 1: además, 1 :append a LEADS (mock con tab vacío →
    // PUT de header + append, ambos a 'LEADS', nunca al RRHH).
    expect(seen.some((s) => s.url.includes(":append") && s.url.includes("LEADS_RRHH"))).toBe(false);
    const rawAppends = seen.filter((s) => s.url.includes(":append"));
    expect(rawAppends).toHaveLength(1);
    expect(decodeURIComponent(rawAppends[0].url)).toContain("'LEADS'");
    expect((rawAppends[0].body as { values: string[][] }).values[0]).toHaveLength(11);
    resetSheetsFetch();
  });

  it("paso 1 en frío: metadata gid + batchUpdate, formato aplicado de una (triangulación)", async () => {
    const saJson = await ephemeralSaJson();
    const seen: Array<{ url: string; method: string; body: unknown }> = [];
    setSheetsFetch(async (url: string, init?: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token") return jsonResponse({ access_token: "tok" });
      seen.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
      if (url.includes(":batchUpdate")) return jsonResponse({});
      return jsonResponse(gidMetadata(DENTALARA_TAB_TCAE, 7));
    });
    await dentalaraAdapter.persistLead(paso1Tcae(), { GOOGLE_SA_JSON: saJson });
    const batch = seen.filter((s) => s.url.includes(":batchUpdate"));
    expect(batch).toHaveLength(1);
    // Sin values.append al RRHH ni GET de patrón: solo metadata + batch.
    // El :append a 'LEADS' es el dual-write del paso 1 (esperado).
    expect(seen.some((s) => s.url.includes(":append") && s.url.includes("LEADS_RRHH"))).toBe(false);
    expect(seen.some((s) => s.url.includes(":append") && decodeURIComponent(s.url).includes("'LEADS'"))).toBe(true);
    expect(seen.some((s) => s.url.includes("includeGridData"))).toBe(false);
    const body = batch[0].body as { requests: Array<{ appendCells: { rows: Array<{ values: Array<{ userEnteredFormat: unknown }> }> } }> };
    expect(body.requests[0].appendCells.rows[0].values[0]).toHaveProperty("userEnteredFormat");
    resetSheetsFetch();
  });

  it("paso 2: tras los GET de merge, UN batchUpdate updateCells con formato y N=10", async () => {
    const saJson = await ephemeralSaJson();
    const leadId = "lead_unico_1";
    const fechaPaso1 = "2026-09-20T10:00:00.000Z";
    const filaPaso1 = [leadId, fechaPaso1, "Prueba Borrar", "+34612345678", "p@example.com", "", "", "", "", ""];
    await resolveDentalaraSheetGid({
      fetchFn: async () => jsonResponse(gidMetadata(DENTALARA_TAB_TCAE, 9)),
      accessToken: "tok",
      sheetId: DENTALARA_SHEET_ID_DEFAULT,
      tab: DENTALARA_TAB_TCAE,
    });
    const seen: Array<{ url: string; method: string; body: unknown }> = [];
    setSheetsFetch(async (url: string, init?: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token") return jsonResponse({ access_token: "tok" });
      seen.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
      if (url.includes("A%3AA")) return jsonResponse({ values: [["ID"], [leadId]] });
      if (url.includes(":batchUpdate")) return jsonResponse({});
      // Header vivo del tab LEADS: el esperado (dual-write sin PUT de extensión).
      if (decodeURIComponent(url).includes("'LEADS'")) return jsonResponse({ values: [DENTALARA_RAW_HEADER] });
      return jsonResponse({ values: [filaPaso1] });
    });
    const res = await dentalaraAdapter.persistLead(
      {
        nombre: "Prueba Borrar",
        telefono: "612345678",
        consent: true,
        clinic: "dentalara",
        utms: {},
        slug: "reclutamiento-tcae",
        step: 2,
        lead_id: leadId,
        titulacion: "Sí",
        motivacion: "Me desenvuelvo bien",
      } as never,
      { GOOGLE_SA_JSON: saJson },
    );
    expect(res).toBeUndefined();
    const batch = seen.filter((s) => s.url.includes(":batchUpdate"));
    expect(batch).toHaveLength(1);
    const body = batch[0].body as {
      requests: Array<{
        updateCells: {
          range: { sheetId: number; startRowIndex: number; endRowIndex: number };
          rows: Array<{ values: Array<{ userEnteredValue: { stringValue: string }; userEnteredFormat: unknown }> }>;
          fields: string;
        };
      }>;
    };
    const upd = body.requests[0].updateCells;
    expect(upd.range.sheetId).toBe(9);
    expect(upd.range.startRowIndex).toBe(1);
    expect(upd.range.endRowIndex).toBe(2);
    const cells = upd.rows[0].values;
    // N=10 exacto, merge sin blanquear paso 1, formato embebido.
    expect(cells).toHaveLength(10);
    expect(cells[0].userEnteredValue).toEqual({ stringValue: leadId });
    expect(cells[1].userEnteredValue).toEqual({ stringValue: fechaPaso1 });
    expect(cells[2].userEnteredValue).toEqual({ stringValue: "Prueba Borrar" });
    expect(cells[5].userEnteredValue).toEqual({ stringValue: "Sí" });
    expect(cells[9].userEnteredValue).toEqual({ stringValue: "Me desenvuelvo bien" });
    expect(cells[0]).toHaveProperty("userEnteredFormat");
    expect(upd.fields).toContain("userEnteredValue");
    expect(upd.fields).toContain("userEnteredFormat");
    // Sin PUT values al RRHH ni GET patrón (el header vivo de LEADS ya es el esperado).
    expect(seen.some((s) => s.method === "PUT" && !decodeURIComponent(s.url).includes("'LEADS'"))).toBe(false);
    expect(seen.some((s) => s.url.includes("includeGridData"))).toBe(false);
    // Dual-write paso 2: además del updateCells RRHH, 1 PUT a 'LEADS'
    // (update por ID sobre la fila del paso 1, 11 columnas con ID primero
    // y la misma fecha del paso 1) — sin :append, sin duplicar.
    expect(seen.filter((s) => s.url.includes(":append"))).toHaveLength(0);
    const rawPuts = seen.filter((s) => s.method === "PUT" && decodeURIComponent(s.url).includes("'LEADS'"));
    expect(rawPuts).toHaveLength(1);
    expect(decodeURIComponent(rawPuts[0].url)).toContain("A2");
    const rawValues = (rawPuts[0].body as { values: string[][] }).values[0];
    expect(rawValues).toHaveLength(11);
    expect(rawValues.slice(0, 6)).toEqual([
      leadId,
      fechaPaso1,
      "Prueba Borrar",
      "612345678",
      "p@example.com",
      "reclutamiento-tcae",
    ]);
    resetSheetsFetch();
  });

  it("paso 2 TCAE: MANEJO combinado con \\n intacto en la celda (triangulación)", async () => {
    const saJson = await ephemeralSaJson();
    const leadId = "lead_unico_manejo";
    const filaPaso1 = [leadId, "2026-09-20T10:00:00.000Z", "Prueba Borrar", "+34612345678", "p@example.com", "", "", "", "", ""];
    let manejo = "";
    setSheetsFetch(async (url: string, init?: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token") return jsonResponse({ access_token: "tok" });
      if (url.includes("A%3AA")) return jsonResponse({ values: [["ID"], [leadId]] });
      if (url.includes(":batchUpdate")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          requests: Array<{ updateCells: { rows: Array<{ values: Array<{ userEnteredValue: { stringValue: string } }> }> } }>;
        };
        manejo = body.requests[0].updateCells.rows[0].values[7].userEnteredValue.stringValue;
        return jsonResponse({});
      }
      if (url.includes("/spreadsheets/")) return jsonResponse(gidMetadata(DENTALARA_TAB_TCAE, 9));
      return jsonResponse({ values: [filaPaso1] });
    });
    await dentalaraAdapter.persistLead(
      {
        nombre: "Prueba Borrar",
        telefono: "612345678",
        consent: true,
        clinic: "dentalara",
        utms: {},
        slug: "reclutamiento-tcae",
        step: 2,
        lead_id: leadId,
        manejo_radio: "Sí",
        manejo_orto: "No",
      } as never,
      { GOOGLE_SA_JSON: saJson },
    );
    expect(manejo).toContain("\n");
    expect(manejo).toContain("RADIO:Sí");
    resetSheetsFetch();
  });

  it("fallo del batchUpdate → error útil, no ok silencioso (append y update)", async () => {
    const saJson = await ephemeralSaJson();
    // Paso 1: append 403.
    setSheetsFetch(async (url: string) => {
      if (url === "https://oauth2.googleapis.com/token") return jsonResponse({ access_token: "tok" });
      if (url.includes(":batchUpdate")) return jsonResponse({ error: { status: "PERMISSION_DENIED" } }, 403);
      if (url.includes("/spreadsheets/")) return jsonResponse(gidMetadata(DENTALARA_TAB_COMERCIAL, 3));
      return jsonResponse({});
    });
    await expect(
      dentalaraAdapter.persistLead(
        { ...paso1Tcae(), slug: "reclutamiento-comercial" } as never,
        { GOOGLE_SA_JSON: saJson },
      ),
    ).rejects.toThrow("sheets_append_failed");
    // Paso 2: update 500.
    clearDentalaraSheetGidCache();
    const leadId = "lead_unico_fail";
    const filaPaso1 = [leadId, "2026-09-20T10:00:00.000Z", "Prueba Borrar", "+34612345678", "p@example.com", "", "", "", "", ""];
    setSheetsFetch(async (url: string) => {
      if (url === "https://oauth2.googleapis.com/token") return jsonResponse({ access_token: "tok" });
      if (url.includes(":batchUpdate")) return jsonResponse({ error: { status: "INTERNAL" } }, 500);
      if (url.includes("A%3AA")) return jsonResponse({ values: [["ID"], [leadId]] });
      if (url.includes("/spreadsheets/")) return jsonResponse(gidMetadata(DENTALARA_TAB_TCAE, 9));
      return jsonResponse({ values: [filaPaso1] });
    });
    await expect(
      dentalaraAdapter.persistLead(
        {
          nombre: "Prueba Borrar",
          telefono: "612345678",
          consent: true,
          clinic: "dentalara",
          utms: {},
          slug: "reclutamiento-tcae",
          step: 2,
          lead_id: leadId,
          titulacion: "Sí",
        } as never,
        { GOOGLE_SA_JSON: saJson },
      ),
    ).rejects.toThrow("sheets_update_failed");
    resetSheetsFetch();
  });

  it("resolveDentalaraSheetGid cachea por tab: 2 resolves → 1 GET (triangulación)", async () => {
    let calls = 0;
    const fetchFn = async () => {
      calls += 1;
      return jsonResponse(gidMetadata(DENTALARA_TAB_TCAE, 7));
    };
    const first = await resolveDentalaraSheetGid({ fetchFn, accessToken: "t", sheetId: "S", tab: DENTALARA_TAB_TCAE });
    const second = await resolveDentalaraSheetGid({ fetchFn, accessToken: "t", sheetId: "S", tab: DENTALARA_TAB_TCAE });
    expect(first).toBe(7);
    expect(second).toBe(7);
    expect(calls).toBe(1);
  });

  it("appendDentalaraRowWithFormat directo: 1 POST con appendCells (triangulación comercial N=10)", async () => {
    const seen: Array<{ url: string; body: unknown }> = [];
    await appendDentalaraRowWithFormat({
      fetchFn: async (url: string, init?: RequestInit) => {
        seen.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
        return jsonResponse({});
      },
      accessToken: "tok",
      sheetId: "SHEET",
      sheetGid: 5,
      row: Array.from({ length: 10 }, (_, i) => `v${i}`),
    });
    expect(seen).toHaveLength(1);
    const body = seen[0].body as { requests: Array<{ appendCells: { rows: Array<{ values: unknown[] }> } }> };
    expect(body.requests[0].appendCells.rows[0].values).toHaveLength(10);
  });

  it("updateDentalaraRowWithFormat directo: rango exacto de la fila (triangulación)", async () => {
    const seen: Array<{ url: string; body: unknown }> = [];
    await updateDentalaraRowWithFormat({
      fetchFn: async (url: string, init?: RequestInit) => {
        seen.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
        return jsonResponse({});
      },
      accessToken: "tok",
      sheetId: "SHEET",
      sheetGid: 5,
      sheetRow: 4,
      headerLength: 10,
      row: Array.from({ length: 10 }, (_, i) => `v${i}`),
    });
    expect(seen).toHaveLength(1);
    const body = seen[0].body as {
      requests: Array<{ updateCells: { range: { startRowIndex: number; endRowIndex: number; endColumnIndex: number } } }>;
    };
    expect(body.requests[0].updateCells.range.startRowIndex).toBe(3);
    expect(body.requests[0].updateCells.range.endRowIndex).toBe(4);
    expect(body.requests[0].updateCells.range.endColumnIndex).toBe(10);
  });
});
