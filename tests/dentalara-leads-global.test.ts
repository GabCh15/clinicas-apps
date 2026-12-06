import { describe, expect, it, beforeEach, vi } from "vitest";
import {
  clearDentalaraMock,
  dentalaraAdapter,
  DENTALARA_RAW_HEADER,
  DENTALARA_RAW_HEADER_LEGACY,
  DENTALARA_RAW_TAB,
  DENTALARA_TAB_COMERCIAL,
  generateDentalaraLeadId,
  getDentalaraMock,
  isLegacyDentalaraRawHeader,
  leadRowToDentalaraRawValues,
} from "../functions/api/adapters/dentalara";
import { newEdadTempranaId } from "../functions/api/adapters/sanchez-arranz";
import type { LeadRow } from "../functions/api/adapters/base";
import { handleLeadRequest, clearRateLimit } from "../functions/api/lead";
import {
  clearAccessTokenCache,
  clearDentalaraSheetGidCache,
  resetSheetsFetch,
  setSheetsFetch,
} from "../functions/api/adapters/sheets";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ENV = { SHEETS_MOCK: "1" };

/** UTMs tal como llegan en la query de los anuncios de Meta. */
const AD_UTMS = {
  utm_source: "facebook",
  utm_medium: "paid_social",
  utm_campaign: "123456789",
  utm_content: "987654321",
  utm_term: "555444333",
};

function paso1Body() {
  return {
    clinic: "dentalara",
    slug: "reclutamiento-comercial",
    step: 1,
    nombre: "Ana Pérez",
    telefono: "612345678",
    email: "ana@example.com",
    consent: true as const,
    utms: { ...AD_UTMS },
  };
}

function paso2Body(leadId: string, utms: Record<string, string> = AD_UTMS) {
  return {
    ...paso1Body(),
    step: 2,
    lead_id: leadId,
    utms: { ...utms },
    autonomo: "Sí, estoy de alta",
    exp_venta: "1 a 3 años",
    cierre_3k: "Alguna vez",
    exp_dental: "Sí",
    exp_cierres: "No",
    motivacion: "cierro bien",
  };
}

describe("dentalara ID igual que sanchez vuelta-cole (UUID pelado)", () => {
  it("generateDentalaraLeadId: UUID v4, mismo formato que newEdadTempranaId", () => {
    const id = generateDentalaraLeadId();
    expect(id).toMatch(UUID_RE);
    // Mismo cálculo: ambos delegan en crypto.randomUUID().
    expect(newEdadTempranaId()).toMatch(UUID_RE);
    expect(generateDentalaraLeadId()).not.toBe(id);
  });

  it("paso 1 mock devuelve lead_id UUID", async () => {
    clearDentalaraMock();
    clearRateLimit();
    const r = await handleLeadRequest(paso1Body(), ENV, dentalaraAdapter);
    expect(r.status).toBe(200);
    expect((r.json as { lead_id?: string }).lead_id).toMatch(UUID_RE);
  });
});

describe("dentalara LEADS global (11 columnas, ID primera)", () => {
  beforeEach(() => {
    clearDentalaraMock();
    clearRateLimit();
  });

  it("header exacto: ID + FECHA ENTRADA + contacto + SLUG + 5 UTMs", () => {
    expect(DENTALARA_RAW_TAB).toBe("LEADS");
    expect(DENTALARA_RAW_HEADER).toEqual([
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
    ]);
  });

  it("header legacy (era c72db28): 10 columnas sin ID, para detectar y migrar", () => {
    expect(DENTALARA_RAW_HEADER_LEGACY).toEqual([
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
    ]);
    expect(isLegacyDentalaraRawHeader([...DENTALARA_RAW_HEADER_LEGACY])).toBe(true);
    expect(isLegacyDentalaraRawHeader([...DENTALARA_RAW_HEADER])).toBe(false);
    expect(isLegacyDentalaraRawHeader([])).toBe(false);
    expect(isLegacyDentalaraRawHeader(["ID", "OTRA"])).toBe(false);
  });

  it("mapper: 11 valores en orden, ID primero, con UTMs de anuncio", () => {
    const row: LeadRow = {
      nombre: "Ana Pérez",
      telefono: "612345678",
      email: "ana@example.com",
      slug: "reclutamiento-comercial",
      consent: true,
      clinic: "dentalara",
      lead_id: "lead_abc123",
      utms: { ...AD_UTMS },
    };
    expect(leadRowToDentalaraRawValues(row, "2026-09-30T00:00:00.000Z")).toEqual([
      "lead_abc123",
      "2026-09-30T00:00:00.000Z",
      "Ana Pérez",
      "612345678",
      "ana@example.com",
      "reclutamiento-comercial",
      "facebook",
      "paid_social",
      "123456789",
      "987654321",
      "555444333",
    ]);
  });

  it("mapper: opcionales ausentes → '' (ID y fecha siempre presentes)", () => {
    const minimal: LeadRow = {
      nombre: "A",
      telefono: "612345678",
      consent: true,
      clinic: "dentalara",
      lead_id: "lead_min",
      utms: {},
    };
    expect(leadRowToDentalaraRawValues(minimal, "f")).toEqual([
      "lead_min",
      "f",
      "A",
      "612345678",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
    ]);
  });

  it("mapper sin lead_id falla en voz alta (sin ID no hay update en paso 2)", () => {
    expect(() =>
      leadRowToDentalaraRawValues(
        { nombre: "A", telefono: "612345678", consent: true, clinic: "dentalara", utms: {} },
        "f",
      ),
    ).toThrow("missing_lead_id");
  });

  it("mock: paso 1 dual (RRHH + LEADS con ID); paso 2 actualiza la misma fila en ambos", async () => {
    const r1 = await handleLeadRequest(paso1Body(), ENV, dentalaraAdapter);
    const leadId = (r1.json as { lead_id: string }).lead_id;
    expect(getDentalaraMock(DENTALARA_TAB_COMERCIAL)).toHaveLength(1);
    // LEADS nace en el paso 1 con ID + lo disponible.
    const raw1 = getDentalaraMock(DENTALARA_RAW_TAB);
    expect(raw1).toHaveLength(1);
    expect(raw1[0].lead_id).toBe(leadId);

    const r2 = await handleLeadRequest(paso2Body(leadId), ENV, dentalaraAdapter);
    expect(r2.status).toBe(200);
    // Tab RRHH intacto: misma fila completada, sin duplicar.
    const rrhh = getDentalaraMock(DENTALARA_TAB_COMERCIAL);
    expect(rrhh).toHaveLength(1);
    expect(rrhh[0].lead_id).toBe(leadId);
    expect(rrhh[0].autonomo).toBe("Sí, estoy de alta");
    // LEADS bruta: MISMA fila actualizada (invariante col A === lead_id),
    // con contacto + slug + UTMs + campos del paso 2.
    const raw = getDentalaraMock(DENTALARA_RAW_TAB);
    expect(raw).toHaveLength(1);
    expect(raw[0].lead_id).toBe(leadId);
    expect(raw[0].nombre).toBe("Ana Pérez");
    expect(raw[0].telefono).toBe("612345678");
    expect(raw[0].email).toBe("ana@example.com");
    expect(raw[0].slug).toBe("reclutamiento-comercial");
    expect(raw[0].utms).toMatchObject(AD_UTMS);
    expect(raw[0].autonomo).toBe("Sí, estoy de alta");
  });

  it("mock: paso 2 conserva UTMs del paso 1 aunque el paso 2 los pierda", async () => {
    const r1 = await handleLeadRequest(paso1Body(), ENV, dentalaraAdapter);
    const leadId = (r1.json as { lead_id: string }).lead_id;
    const r2 = await handleLeadRequest(paso2Body(leadId, {}), ENV, dentalaraAdapter);
    expect(r2.status).toBe(200);
    expect(getDentalaraMock(DENTALARA_RAW_TAB)).toHaveLength(1);
    expect(getDentalaraMock(DENTALARA_RAW_TAB)[0].utms).toMatchObject(AD_UTMS);
  });

  it("mock: paso 2 con lead_id desconocido no escribe en LEADS (404)", async () => {
    const r = await handleLeadRequest(
      { ...paso2Body("no-existe"), autonomo: "Sí, estoy de alta" },
      ENV,
      dentalaraAdapter,
    );
    expect(r.status).toBe(404);
    expect(getDentalaraMock(DENTALARA_RAW_TAB)).toHaveLength(0);
  });
});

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

function gidMetadataAll(): unknown {
  return {
    sheets: [
      { properties: { sheetId: 21, title: DENTALARA_TAB_COMERCIAL } },
      { properties: { sheetId: 99, title: DENTALARA_RAW_TAB } },
    ],
  };
}

describe("dentalara LEADS global en Sheet real (dual-write en dos pasos)", () => {
  beforeEach(() => {
    resetSheetsFetch();
    clearAccessTokenCache();
    clearDentalaraSheetGidCache();
  });

  it("paso 1: batchUpdate RRHH + :append a 'LEADS' con ID primero y misma fecha", async () => {
    const saJson = await ephemeralSaJson();
    const seen: Array<{ url: string; method: string; body: unknown }> = [];
    setSheetsFetch(async (url: string, init?: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token") return jsonResponse({ access_token: "tok" });
      seen.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
      if (url.includes(":batchUpdate")) return jsonResponse({});
      // Header vivo del tab LEADS: ya el canónico (sin migración ni PUT).
      if (decodeURIComponent(url).includes("'LEADS'")) return jsonResponse({ values: [DENTALARA_RAW_HEADER] });
      if (url.includes("/spreadsheets/") && !url.includes("/values/") && !url.includes(":batchUpdate"))
        return jsonResponse(gidMetadataAll());
      return jsonResponse({});
    });
    const r1 = await handleLeadRequest(paso1Body(), { GOOGLE_SA_JSON: saJson }, dentalaraAdapter);
    expect(r1.status).toBe(200);
    const leadId = (r1.json as { lead_id: string }).lead_id;
    expect(leadId).toMatch(UUID_RE);
    // RRHH: 1 batchUpdate appendCells de 10.
    const batch = seen.filter((s) => s.url.includes(":batchUpdate"));
    expect(batch).toHaveLength(1);
    const rrhhCells = (
      batch[0].body as {
        requests: Array<{ appendCells: { rows: Array<{ values: Array<{ userEnteredValue: { stringValue: string } }> }> } }>;
      }
    ).requests[0].appendCells.rows[0].values.map((c) => c.userEnteredValue.stringValue);
    expect(rrhhCells[0]).toBe(leadId);
    // LEADS: 1 :append de 11 con ID primero y la MISMA fecha que RRHH.
    const appends = seen.filter((s) => s.url.includes(":append"));
    expect(appends).toHaveLength(1);
    expect(decodeURIComponent(appends[0].url)).toContain("'LEADS'");
    const rawValues = (appends[0].body as { values: string[][] }).values[0];
    expect(rawValues).toHaveLength(11);
    expect(rawValues[0]).toBe(leadId);
    expect(rawValues[1]).toBe(rrhhCells[1]);
    expect(rawValues.slice(2)).toEqual([
      "Ana Pérez",
      "612345678",
      "ana@example.com",
      "reclutamiento-comercial",
      "facebook",
      "paid_social",
      "123456789",
      "987654321",
      "555444333",
    ]);
    resetSheetsFetch();
  });

  it("paso 2: RRHH updateCells + LEADS update por ID (PUT, sin :append), misma fecha", async () => {
    const saJson = await ephemeralSaJson();
    const leadId = "11111111-1111-4111-8111-111111111111";
    const fechaPaso1 = "2026-09-30T10:00:00.000Z";
    const filaPaso1 = [leadId, fechaPaso1, "Ana Pérez", "612345678", "ana@example.com", "", "", "", "", ""];
    const seen: Array<{ url: string; method: string; body: unknown }> = [];
    setSheetsFetch(async (url: string, init?: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token") return jsonResponse({ access_token: "tok" });
      seen.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
      const decoded = decodeURIComponent(url);
      if (decoded.includes("'LEADS'")) {
        if (url.includes("A%3AA")) return jsonResponse({ values: [["ID"], [leadId]] });
        return jsonResponse({ values: [DENTALARA_RAW_HEADER] });
      }
      if (url.includes("A%3AA")) return jsonResponse({ values: [["ID"], [leadId]] });
      if (url.includes(":batchUpdate")) return jsonResponse({});
      if (url.includes("/spreadsheets/") && !url.includes("/values/") && !url.includes(":batchUpdate"))
        return jsonResponse(gidMetadataAll());
      return jsonResponse({ values: [filaPaso1] });
    });
    const r2 = await handleLeadRequest(paso2Body(leadId), { GOOGLE_SA_JSON: saJson }, dentalaraAdapter);
    expect(r2.status).toBe(200);
    // RRHH: 1 batchUpdate updateCells.
    const batch = seen.filter((s) => s.url.includes(":batchUpdate"));
    expect(batch).toHaveLength(1);
    // LEADS: 0 appends — la fila del paso 1 se ACTUALIZA por ID.
    expect(seen.filter((s) => s.url.includes(":append"))).toHaveLength(0);
    const puts = seen.filter((s) => s.method === "PUT" && decodeURIComponent(s.url).includes("'LEADS'"));
    // PUTs a LEADS: ninguno de header (ya canónico) + 1 de la fila.
    expect(puts).toHaveLength(1);
    expect(decodeURIComponent(puts[0].url)).toContain("A2");
    const rawValues = (puts[0].body as { values: string[][] }).values[0];
    expect(rawValues).toHaveLength(11);
    expect(rawValues).toEqual(
      leadRowToDentalaraRawValues(
        {
          nombre: "Ana Pérez",
          telefono: "612345678",
          email: "ana@example.com",
          slug: "reclutamiento-comercial",
          consent: true,
          clinic: "dentalara",
          lead_id: leadId,
          utms: { ...AD_UTMS },
        },
        fechaPaso1,
      ),
    );
    resetSheetsFetch();
  });

  it("paso 2 sin fila LEADS (paso 1 previo al dual-write): append de fallback sin duplicar", async () => {
    const saJson = await ephemeralSaJson();
    const leadId = "33333333-3333-4333-8333-333333333333";
    const fechaPaso1 = "2026-09-30T10:00:00.000Z";
    const filaPaso1 = [leadId, fechaPaso1, "Ana Pérez", "612345678", "ana@example.com", "", "", "", "", ""];
    const seen: Array<{ url: string; method: string; body: unknown }> = [];
    setSheetsFetch(async (url: string, init?: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token") return jsonResponse({ access_token: "tok" });
      seen.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
      const decoded = decodeURIComponent(url);
      if (decoded.includes("'LEADS'")) {
        // Col A sin la fila (el paso 1 no la creó) → fallback a append.
        if (url.includes("A%3AA")) return jsonResponse({ values: [["ID"]] });
        return jsonResponse({ values: [DENTALARA_RAW_HEADER] });
      }
      if (url.includes("A%3AA")) return jsonResponse({ values: [["ID"], [leadId]] });
      if (url.includes(":batchUpdate")) return jsonResponse({});
      if (url.includes("/spreadsheets/") && !url.includes("/values/") && !url.includes(":batchUpdate"))
        return jsonResponse(gidMetadataAll());
      return jsonResponse({ values: [filaPaso1] });
    });
    const r2 = await handleLeadRequest(paso2Body(leadId), { GOOGLE_SA_JSON: saJson }, dentalaraAdapter);
    expect(r2.status).toBe(200);
    const appends = seen.filter((s) => s.url.includes(":append"));
    expect(appends).toHaveLength(1);
    const rawValues = (appends[0].body as { values: string[][] }).values[0];
    expect(rawValues).toHaveLength(11);
    expect(rawValues[0]).toBe(leadId);
    expect(rawValues[1]).toBe(fechaPaso1);
    resetSheetsFetch();
  });

  it("migración legacy: header de 10 cols → 1 batchUpdate (insertDimension + header) y luego append", async () => {
    const saJson = await ephemeralSaJson();
    const seen: Array<{ url: string; method: string; body: unknown }> = [];
    setSheetsFetch(async (url: string, init?: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token") return jsonResponse({ access_token: "tok" });
      seen.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
      if (url.includes(":batchUpdate")) return jsonResponse({});
      // Tab LEADS aún con el header legacy de 10 columnas sin ID.
      if (decodeURIComponent(url).includes("'LEADS'"))
        return jsonResponse({ values: [DENTALARA_RAW_HEADER_LEGACY] });
      if (url.includes("/spreadsheets/") && !url.includes("/values/") && !url.includes(":batchUpdate"))
        return jsonResponse(gidMetadataAll());
      return jsonResponse({});
    });
    const r1 = await handleLeadRequest(paso1Body(), { GOOGLE_SA_JSON: saJson }, dentalaraAdapter);
    expect(r1.status).toBe(200);
    const leadId = (r1.json as { lead_id: string }).lead_id;
    const batches = seen.filter((s) => s.url.includes(":batchUpdate"));
    // 1 batch RRHH (appendCells) + 1 migración LEADS (insertDimension + header).
    expect(batches).toHaveLength(2);
    const migration = batches.find(
      (b) =>
        (b.body as { requests: Array<Record<string, unknown>> }).requests[0] !== undefined &&
        "insertDimension" in
          ((b.body as { requests: Array<Record<string, unknown>> }).requests[0] as Record<string, unknown>),
    );
    expect(migration).toBeDefined();
    const reqs = (migration!.body as { requests: [{ insertDimension: { range: Record<string, unknown> } }, { updateCells: { range: Record<string, unknown>; rows: Array<{ values: Array<{ userEnteredValue: { stringValue: string } }> }> } }] }).requests;
    expect(reqs[0].insertDimension.range).toMatchObject({
      sheetId: 99,
      dimension: "COLUMNS",
      startIndex: 0,
      endIndex: 1,
    });
    expect(reqs[1].updateCells.rows[0].values.map((c) => c.userEnteredValue.stringValue)).toEqual(
      DENTALARA_RAW_HEADER,
    );
    // Tras migrar, el append lleva ID primero.
    const appends = seen.filter((s) => s.url.includes(":append"));
    expect(appends).toHaveLength(1);
    expect((appends[0].body as { values: string[][] }).values[0][0]).toBe(leadId);
    resetSheetsFetch();
  });

  it("tab LEADS vacío: PUT del header canónico y luego append", async () => {
    const saJson = await ephemeralSaJson();
    const seen: Array<{ url: string; method: string; body: unknown }> = [];
    setSheetsFetch(async (url: string, init?: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token") return jsonResponse({ access_token: "tok" });
      seen.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
      if (url.includes(":batchUpdate")) return jsonResponse({});
      if (decodeURIComponent(url).includes("'LEADS'")) return jsonResponse({ values: [] });
      if (url.includes("/spreadsheets/") && !url.includes("/values/") && !url.includes(":batchUpdate"))
        return jsonResponse(gidMetadataAll());
      return jsonResponse({});
    });
    const r1 = await handleLeadRequest(paso1Body(), { GOOGLE_SA_JSON: saJson }, dentalaraAdapter);
    expect(r1.status).toBe(200);
    const headerPuts = seen.filter(
      (s) => s.method === "PUT" && decodeURIComponent(s.url).includes("'LEADS'"),
    );
    expect(headerPuts).toHaveLength(1);
    expect((headerPuts[0].body as { values: string[][] }).values[0]).toEqual(DENTALARA_RAW_HEADER);
    expect(seen.filter((s) => s.url.includes(":append"))).toHaveLength(1);
    resetSheetsFetch();
  });

  it("header LEADS inesperado sin ID → degrada: avisa y escribe sólo lo que existe", async () => {
    const saJson = await ephemeralSaJson();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const seen: Array<{ url: string; method: string; body: unknown }> = [];
    setSheetsFetch(async (url: string, init?: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token") return jsonResponse({ access_token: "tok" });
      seen.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
      if (url.includes(":batchUpdate")) return jsonResponse({});
      if (decodeURIComponent(url).includes("'LEADS'"))
        return jsonResponse({ values: [["FECHA", "NOMBRE", "OTRA"]] });
      if (url.includes("/spreadsheets/") && !url.includes("/values/") && !url.includes(":batchUpdate"))
        return jsonResponse(gidMetadataAll());
      return jsonResponse({});
    });
    // El alta NO se pierde por una columna ausente: se escribe lo que la hoja
    // declara y el aviso queda en el log (antes era un 502 con el lead perdido).
    const r1 = await handleLeadRequest(paso1Body(), { GOOGLE_SA_JSON: saJson }, dentalaraAdapter);
    expect(r1.status).toBe(200);
    expect(r1.json).toMatchObject({ ok: true });

    const aviso = warn.mock.calls.find((call) => call[0] === "dentalara_leads_columnas_faltantes");
    expect(aviso).toBeDefined();
    expect(aviso?.[1]).toEqual(DENTALARA_RAW_HEADER.filter((name) => name !== "NOMBRE"));

    // Sólo lo que tiene columna: NOMBRE bajo su nombre, sin inventar posición
    // para el ID ni para los UTMs y sin reescribir la fila 1 del cliente.
    const appends = seen.filter((s) => s.url.includes(":append"));
    expect(appends).toHaveLength(1);
    expect((appends[0].body as { values: string[][] }).values[0]).toEqual(["", "Ana Pérez", ""]);
    expect(
      seen.filter((s) => s.method === "PUT" && decodeURIComponent(s.url).includes("'LEADS'")),
    ).toHaveLength(0);
    warn.mockRestore();
    resetSheetsFetch();
  });

  it("si falla el append a LEADS se propaga el error (igual que sanchez)", async () => {
    const saJson = await ephemeralSaJson();
    const leadId = "22222222-2222-4222-8222-222222222222";
    const filaPaso1 = [leadId, "2026-09-30T10:00:00.000Z", "Ana Pérez", "612345678", "ana@example.com", "", "", "", "", ""];
    setSheetsFetch(async (url: string, init?: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token") return jsonResponse({ access_token: "tok" });
      const decoded = decodeURIComponent(url);
      if (decoded.includes("'LEADS'")) {
        // Sin fila LEADS → fallback a append, que falla con 403.
        if (url.includes(":append")) return jsonResponse({ error: { status: "PERMISSION_DENIED" } }, 403);
        if (url.includes("A%3AA")) return jsonResponse({ values: [["ID"]] });
        return jsonResponse({ values: [DENTALARA_RAW_HEADER] });
      }
      if (url.includes("A%3AA")) return jsonResponse({ values: [["ID"], [leadId]] });
      if (url.includes(":batchUpdate")) return jsonResponse({});
      if (url.includes("/spreadsheets/") && !url.includes("/values/") && !url.includes(":batchUpdate"))
        return jsonResponse({ sheets: [{ properties: { sheetId: 21, title: DENTALARA_TAB_COMERCIAL } }] });
      return jsonResponse({ values: [filaPaso1] });
    });
    await expect(
      dentalaraAdapter.persistLead(
        {
          nombre: "Ana Pérez",
          telefono: "612345678",
          email: "ana@example.com",
          consent: true,
          clinic: "dentalara",
          utms: { ...AD_UTMS },
          slug: "reclutamiento-comercial",
          step: 2,
          lead_id: leadId,
          autonomo: "Sí",
          exp_venta: "1 a 3 años",
          cierre_3k: "No",
          exp_dental: "Sí",
          exp_cierres: "No",
        },
        { GOOGLE_SA_JSON: saJson },
      ),
    ).rejects.toThrow(/sheets_append_failed/);
    resetSheetsFetch();
  });
});
