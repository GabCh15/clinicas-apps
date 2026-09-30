import { describe, expect, it, beforeEach } from "vitest";
import { adapterFor } from "../src/pages/api/lead";
import {
  DENTALARA_SHEET_ID_DEFAULT,
  clearDentalaraMock,
  dentalaraAdapter,
} from "../functions/api/adapters/dentalara";
import { setSheetsFetch, resetSheetsFetch, clearDentalaraSheetGidCache } from "../functions/api/adapters/sheets";
import { handleLeadRequest, clearRateLimit } from "../functions/api/lead";

// Env como el .env real de dev: credenciales presentes, sin SHEET_ID_DENTALARA.
// (se construye por test con ephemeralSaJson; nunca se loguean secretos)

function paso1Body() {
  return {
    clinic: "dentalara",
    slug: "reclutamiento-comercial",
    step: 1,
    nombre: "Ana Pérez",
    telefono: "612345678",
    email: "ana@example.com",
    consent: true as const,
  };
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status });
}

/** Genera un SA JSON efímero con clave RSA real (firma JWT de verdad, red mockeada). */
async function ephemeralSaJson(): Promise<string> {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  let bin = "";
  for (const b of der) bin += String.fromCharCode(b);
  const b64 = btoa(bin);
  const pem = `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----\n`;
  return JSON.stringify({ client_email: "test@test.iam.gserviceaccount.com", private_key: pem });
}

describe("ruta HTTP /api/lead usa dentalaraAdapter (causa real del 500 con credenciales)", () => {
  beforeEach(() => {
    clearDentalaraMock();
    clearRateLimit();
    resetSheetsFetch();
    clearDentalaraSheetGidCache();
  });

  it("adapterFor('dentalara') devuelve dentalaraAdapter, no el genérico", () => {
    expect(adapterFor("dentalara")).toBe(dentalaraAdapter);
  });

  it("paso 1 con credenciales llega al Sheet por defecto (solo HTTP mockeado)", async () => {
    const saJson = await ephemeralSaJson();
    const urls: string[] = [];
    setSheetsFetch(async (url: string) => {
      urls.push(url);
      if (url === "https://oauth2.googleapis.com/token") {
        return jsonResponse({ access_token: "tok-test" });
      }
      if (url.includes("/spreadsheets/") && !url.includes(":batchUpdate")) {
        return jsonResponse({
          sheets: [
            { properties: { sheetId: 21, title: "LEADS_RRHH_COMERCIAL" } },
            { properties: { sheetId: 22, title: "LEADS_RRHH_TCAE" } },
          ],
        });
      }
      return jsonResponse({});
    });
    const r = await handleLeadRequest(paso1Body(), { GOOGLE_SA_JSON: saJson }, dentalaraAdapter);
    expect(r.status).toBe(200);
    expect(typeof (r.json as { lead_id?: unknown }).lead_id).toBe("string");
    expect(urls.some((u) => u.includes(DENTALARA_SHEET_ID_DEFAULT))).toBe(true);
    expect(urls.some((u) => u.includes("LEADS_RRHH_COMERCIAL"))).toBe(true);
    // RRHH: escritura en UN batchUpdate (valores+formato), sin values.append.
    expect(urls.some((u) => u.includes(":batchUpdate"))).toBe(true);
    expect(urls.some((u) => u.includes(":append") && u.includes("LEADS_RRHH"))).toBe(false);
    // Dual-write paso 1: la fila nace también en LEADS global (values.append
    // con ID primero; el header vacío se bootstrapea con PUT).
    expect(urls.some((u) => u.includes(":append") && decodeURIComponent(u).includes("'LEADS'"))).toBe(true);
    resetSheetsFetch();
  });

  it("paso 2 con credenciales actualiza la misma fila (find+merge+batchUpdate reales, HTTP mockeado)", async () => {
    const saJson = await ephemeralSaJson();
    const batches: unknown[] = [];
    setSheetsFetch(async (url: string, init?: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token") {
        return jsonResponse({ access_token: "tok-test" });
      }
      if (url.includes("/values/") && (!init || !init.method || init.method === "GET")) {
        const isColA = url.includes("A%3AA") || url.includes("A:A");
        return jsonResponse(isColA ? { values: [["ID"], ["lead_abc"]] } : { values: [] });
      }
      if (url.includes("/spreadsheets/") && !url.includes(":batchUpdate")) {
        return jsonResponse({
          sheets: [
            { properties: { sheetId: 21, title: "LEADS_RRHH_COMERCIAL" } },
            { properties: { sheetId: 22, title: "LEADS_RRHH_TCAE" } },
          ],
        });
      }
      if (url.includes(":batchUpdate") && init?.method === "POST") {
        batches.push(init?.body ? JSON.parse(String(init.body)) : null);
        return jsonResponse({});
      }
      return jsonResponse({});
    });
    const base = paso1Body();
    const r = await handleLeadRequest(
      {
        ...base,
        step: 2,
        lead_id: "lead_abc",
        autonomo: "Sí, estoy de alta",
        exp_venta: "1 a 3 años",
        cierre_3k: "Alguna vez",
        exp_dental: "Sí",
        exp_cierres: "No",
      },
      { GOOGLE_SA_JSON: saJson },
      dentalaraAdapter,
    );
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ ok: true, redirect: "/gracias-reclutamiento?lead_ok=1" });
    // UN solo batchUpdate updateCells sobre la fila 2 del tab comercial,
    // con formato embebido (sin PUT values).
    expect(batches).toHaveLength(1);
    const body = batches[0] as {
      requests: Array<{
        updateCells: {
          range: { sheetId: number; startRowIndex: number; endRowIndex: number };
          rows: Array<{ values: Array<{ userEnteredFormat: unknown }> }>;
        };
      }>;
    };
    expect(body.requests[0].updateCells.range.sheetId).toBe(21);
    expect(body.requests[0].updateCells.range.startRowIndex).toBe(1);
    expect(body.requests[0].updateCells.range.endRowIndex).toBe(2);
    expect(body.requests[0].updateCells.rows[0].values[0]).toHaveProperty("userEnteredFormat");
    resetSheetsFetch();
  });

  it("fallo del Sheet real devuelve error útil 502 con código, no 500 genérico", async () => {
    const saJson = await ephemeralSaJson();
    setSheetsFetch(async (url: string) => {
      if (url === "https://oauth2.googleapis.com/token") {
        return jsonResponse({ access_token: "tok-test" });
      }
      if (url.includes("/spreadsheets/") && !url.includes(":batchUpdate")) {
        return jsonResponse({
          sheets: [
            { properties: { sheetId: 21, title: "LEADS_RRHH_COMERCIAL" } },
            { properties: { sheetId: 22, title: "LEADS_RRHH_TCAE" } },
          ],
        });
      }
      if (url.includes(":batchUpdate")) {
        return jsonResponse({ error: { code: 403 } }, 403); // Sheet no escribible
      }
      return jsonResponse({ values: [] });
    });
    const r = await handleLeadRequest(paso1Body(), { GOOGLE_SA_JSON: saJson }, dentalaraAdapter);
    expect(r.status).toBe(502);
    expect(r.json).toEqual({ ok: false, error: "sheets_append_failed:403" });
    resetSheetsFetch();
  });

  it("credenciales inválidas devuelven 500 con código específico", async () => {
    const r = await handleLeadRequest(paso1Body(), { GOOGLE_SA_JSON: "no-es-json" }, dentalaraAdapter);
    expect(r.status).toBe(500);
    expect(r.json).toEqual({ ok: false, error: "invalid GOOGLE_SA_JSON" });
  });
});

