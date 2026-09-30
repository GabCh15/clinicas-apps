import { describe, expect, it, beforeEach } from "vitest";
import {
  clearDentalaraMock,
  dentalaraAdapter,
  DENTALARA_RAW_HEADER,
  DENTALARA_RAW_TAB,
  DENTALARA_TAB_COMERCIAL,
  generateDentalaraLeadId,
  getDentalaraMock,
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

describe("dentalara LEADS global (10 columnas)", () => {
  beforeEach(() => {
    clearDentalaraMock();
    clearRateLimit();
  });

  it("header exacto: FECHA ENTRADA + contacto + SLUG + 5 UTMs", () => {
    expect(DENTALARA_RAW_TAB).toBe("LEADS");
    expect(DENTALARA_RAW_HEADER).toEqual([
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

  it("mapper: 10 valores en orden con UTMs de anuncio", () => {
    const row: LeadRow = {
      nombre: "Ana Pérez",
      telefono: "612345678",
      email: "ana@example.com",
      slug: "reclutamiento-comercial",
      consent: true,
      clinic: "dentalara",
      utms: { ...AD_UTMS },
    };
    expect(leadRowToDentalaraRawValues(row, "2026-09-30T00:00:00.000Z")).toEqual([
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

  it("mapper: opcionales ausentes → ''", () => {
    const minimal: LeadRow = {
      nombre: "A",
      telefono: "612345678",
      consent: true,
      clinic: "dentalara",
      utms: {},
    };
    expect(leadRowToDentalaraRawValues(minimal, "f")).toEqual([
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

  it("mock: paso 1 NO escribe en LEADS; paso 2 dual (RRHH + LEADS)", async () => {
    const r1 = await handleLeadRequest(paso1Body(), ENV, dentalaraAdapter);
    const leadId = (r1.json as { lead_id: string }).lead_id;
    expect(getDentalaraMock(DENTALARA_TAB_COMERCIAL)).toHaveLength(1);
    expect(getDentalaraMock(DENTALARA_RAW_TAB)).toHaveLength(0);

    const r2 = await handleLeadRequest(paso2Body(leadId), ENV, dentalaraAdapter);
    expect(r2.status).toBe(200);
    // Tab RRHH intacto: misma fila completada, sin duplicar.
    const rrhh = getDentalaraMock(DENTALARA_TAB_COMERCIAL);
    expect(rrhh).toHaveLength(1);
    expect(rrhh[0].lead_id).toBe(leadId);
    expect(rrhh[0].autonomo).toBe("Sí, estoy de alta");
    // LEADS bruta: 1 fila con contacto + slug + UTMs.
    const raw = getDentalaraMock(DENTALARA_RAW_TAB);
    expect(raw).toHaveLength(1);
    expect(raw[0].nombre).toBe("Ana Pérez");
    expect(raw[0].telefono).toBe("612345678");
    expect(raw[0].email).toBe("ana@example.com");
    expect(raw[0].slug).toBe("reclutamiento-comercial");
    expect(raw[0].utms).toMatchObject(AD_UTMS);
  });

  it("mock: paso 2 conserva UTMs del paso 1 aunque el paso 2 los pierda", async () => {
    const r1 = await handleLeadRequest(paso1Body(), ENV, dentalaraAdapter);
    const leadId = (r1.json as { lead_id: string }).lead_id;
    const r2 = await handleLeadRequest(paso2Body(leadId, {}), ENV, dentalaraAdapter);
    expect(r2.status).toBe(200);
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

describe("dentalara LEADS global en Sheet real (dual-write paso 2)", () => {
  beforeEach(() => {
    resetSheetsFetch();
    clearAccessTokenCache();
    clearDentalaraSheetGidCache();
  });

  it("paso 2: 1 batchUpdate (RRHH updateCells) + 1 :append a 'LEADS' con misma fecha", async () => {
    const saJson = await ephemeralSaJson();
    const leadId = "11111111-1111-4111-8111-111111111111";
    const fechaPaso1 = "2026-09-30T10:00:00.000Z";
    const filaPaso1 = [leadId, fechaPaso1, "Ana Pérez", "612345678", "ana@example.com", "", "", "", "", ""];
    const seen: Array<{ url: string; method: string; body: unknown }> = [];
    setSheetsFetch(async (url: string, init?: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token") return jsonResponse({ access_token: "tok" });
      seen.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
      if (url.includes("A%3AA")) return jsonResponse({ values: [["ID"], [leadId]] });
      if (url.includes(":batchUpdate")) return jsonResponse({});
      // Header vivo del tab LEADS: el esperado (sin PUT de extensión).
      if (decodeURIComponent(url).includes("'LEADS'")) return jsonResponse({ values: [DENTALARA_RAW_HEADER] });
      if (url.includes("/spreadsheets/") && !url.includes("/values/") && !url.includes(":batchUpdate"))
        return jsonResponse({ sheets: [{ properties: { sheetId: 21, title: DENTALARA_TAB_COMERCIAL } }] });
      return jsonResponse({ values: [filaPaso1] });
    });
    const r2 = await handleLeadRequest(paso2Body(leadId), { GOOGLE_SA_JSON: saJson }, dentalaraAdapter);
    expect(r2.status).toBe(200);
    const batch = seen.filter((s) => s.url.includes(":batchUpdate"));
    expect(batch).toHaveLength(1);
    const appends = seen.filter((s) => s.url.includes(":append"));
    expect(appends).toHaveLength(1);
    expect(decodeURIComponent(appends[0].url)).toContain("'LEADS'");
    const rawValues = (appends[0].body as { values: string[][] }).values[0];
    expect(rawValues).toHaveLength(10);
    expect(rawValues).toEqual(leadRowToDentalaraRawValues(
      {
        nombre: "Ana Pérez",
        telefono: "612345678",
        email: "ana@example.com",
        slug: "reclutamiento-comercial",
        consent: true,
        clinic: "dentalara",
        utms: { ...AD_UTMS },
      },
      fechaPaso1,
    ));
    resetSheetsFetch();
  });

  it("si falla el append a LEADS se propaga el error (igual que sanchez)", async () => {
    const saJson = await ephemeralSaJson();
    const leadId = "22222222-2222-4222-8222-222222222222";
    const filaPaso1 = [leadId, "2026-09-30T10:00:00.000Z", "Ana Pérez", "612345678", "ana@example.com", "", "", "", "", ""];
    setSheetsFetch(async (url: string, init?: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token") return jsonResponse({ access_token: "tok" });
      if (url.includes("A%3AA")) return jsonResponse({ values: [["ID"], [leadId]] });
      if (url.includes(":batchUpdate")) return jsonResponse({});
      if (url.includes(":append")) return jsonResponse({ error: { status: "PERMISSION_DENIED" } }, 403);
      if (decodeURIComponent(url).includes("'LEADS'")) return jsonResponse({ values: [DENTALARA_RAW_HEADER] });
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
