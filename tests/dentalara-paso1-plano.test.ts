import { describe, expect, it, beforeEach } from "vitest";
import {
  clearDentalaraMock,
  DENTALARA_TAB_COMERCIAL,
  DENTALARA_TAB_TCAE,
  dentalaraAdapter,
  shouldUseDentalaraMock,
} from "../functions/api/adapters/dentalara";
import { setSheetsFetch, resetSheetsFetch, clearDentalaraSheetGidCache } from "../functions/api/adapters/sheets";
import { handleLeadRequest, clearRateLimit } from "../functions/api/lead";

/**
 * Payload PLANO exacto del form paso 1 (FormLeadDentalara.astro):
 * {clinic, slug, step, nombre, telefono, email, consent, hp, utms}.
 * Sin `payload` anidado: el contrato real es plano.
 */
function paso1PlanoTcae() {
  return {
    clinic: "dentalara",
    slug: "reclutamiento-tcae",
    step: 1,
    nombre: "María López",
    telefono: "612345678",
    email: "maria@example.com",
    consent: true as const,
    hp: "",
    utms: {},
  };
}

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
  const b64 = btoa(bin);
  const pem = `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----\n`;
  return JSON.stringify({ client_email: "test@test.iam.gserviceaccount.com", private_key: pem });
}

describe("paso 1 plano dentalara llega al Sheet real (bug: 200 sin fila)", () => {
  beforeEach(() => {
    clearDentalaraMock();
    clearRateLimit();
    resetSheetsFetch();
    clearDentalaraSheetGidCache();
  });

  function gidMetadataBoth(): unknown {
    return {
      sheets: [
        { properties: { sheetId: 21, title: DENTALARA_TAB_COMERCIAL } },
        { properties: { sheetId: 22, title: DENTALARA_TAB_TCAE } },
      ],
    };
  }

  it("payload plano TCAE con credenciales toca el Sheet real (tab TCAE)", async () => {
    const saJson = await ephemeralSaJson();
    const urls: string[] = [];
    setSheetsFetch(async (url: string) => {
      urls.push(url);
      if (url === "https://oauth2.googleapis.com/token") return jsonResponse({ access_token: "tok" });
      if (url.includes("/spreadsheets/") && !url.includes(":batchUpdate")) return jsonResponse(gidMetadataBoth());
      return jsonResponse({});
    });
    const r = await handleLeadRequest(paso1PlanoTcae(), { GOOGLE_SA_JSON: saJson }, dentalaraAdapter);
    expect(r.status).toBe(200);
    expect(typeof (r.json as { lead_id?: unknown }).lead_id).toBe("string");
    expect((r.json as { mock?: unknown }).mock).toBeUndefined();
    expect(urls.some((u) => u.includes(DENTALARA_TAB_TCAE))).toBe(true);
    resetSheetsFetch();
  });

  it("payload plano comercial con credenciales toca el tab COMERCIAL (triangulación)", async () => {
    const saJson = await ephemeralSaJson();
    const urls: string[] = [];
    setSheetsFetch(async (url: string) => {
      urls.push(url);
      if (url === "https://oauth2.googleapis.com/token") return jsonResponse({ access_token: "tok" });
      if (url.includes("/spreadsheets/") && !url.includes(":batchUpdate")) return jsonResponse(gidMetadataBoth());
      return jsonResponse({});
    });
    const r = await handleLeadRequest(
      { ...paso1PlanoTcae(), slug: "reclutamiento-comercial" },
      { GOOGLE_SA_JSON: saJson },
      dentalaraAdapter,
    );
    expect(r.status).toBe(200);
    expect(typeof (r.json as { lead_id?: unknown }).lead_id).toBe("string");
    expect(urls.some((u) => u.includes(DENTALARA_TAB_COMERCIAL))).toBe(true);
    resetSheetsFetch();
  });

  it("sin credenciales (proceso dev viejo) el 200 avisa mock:true y no toca HTTP", async () => {
    const calls: string[] = [];
    setSheetsFetch(async (url: string) => {
      calls.push(url);
      return jsonResponse({});
    });
    const r = await handleLeadRequest(paso1PlanoTcae(), {}, dentalaraAdapter);
    expect(r.status).toBe(200);
    expect(typeof (r.json as { lead_id?: unknown }).lead_id).toBe("string");
    expect((r.json as { mock?: unknown }).mock).toBe(true);
    expect(calls).toHaveLength(0);
    resetSheetsFetch();
  });

  it("credenciales solo-espacios cuentan como ausentes (mock-gate trim)", () => {
    expect(shouldUseDentalaraMock({ GOOGLE_SA_JSON: "   " })).toBe(true);
  });
});
