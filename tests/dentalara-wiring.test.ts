import { describe, expect, it, beforeEach } from "vitest";
import { adapterFor } from "../src/pages/api/lead";
import {
  DENTALARA_SHEET_ID_DEFAULT,
  clearDentalaraMock,
  dentalaraAdapter,
} from "../functions/api/adapters/dentalara";
import { setSheetsFetch, resetSheetsFetch } from "../functions/api/adapters/sheets";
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
      if (url.includes("/values/") && !url.includes(":append")) {
        return jsonResponse({ values: [] }); // tab vacío → escribe header + append
      }
      return jsonResponse({});
    });
    const r = await handleLeadRequest(paso1Body(), { GOOGLE_SA_JSON: saJson }, dentalaraAdapter);
    expect(r.status).toBe(200);
    expect(typeof (r.json as { lead_id?: unknown }).lead_id).toBe("string");
    expect(urls.some((u) => u.includes(DENTALARA_SHEET_ID_DEFAULT))).toBe(true);
    expect(urls.some((u) => u.includes("LEADS_RRHH_COMERCIAL"))).toBe(true);
    resetSheetsFetch();
  });

  it("paso 2 con credenciales actualiza la misma fila (find+update reales, HTTP mockeado)", async () => {
    const saJson = await ephemeralSaJson();
    const puts: string[] = [];
    setSheetsFetch(async (url: string, init?: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token") {
        return jsonResponse({ access_token: "tok-test" });
      }
      if (url.includes("/values/") && (!init || !init.method || init.method === "GET")) {
        const isColA = url.includes("A%3AA") || url.includes("A:A");
        return jsonResponse(isColA ? { values: [["ID"], ["lead_abc"]] } : { values: [] });
      }
      if (init?.method === "PUT") {
        puts.push(url);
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
    // updateRowValues escribe la fila 2 (header + lead_abc) del tab comercial
    expect(puts.some((u) => u.includes("LEADS_RRHH_COMERCIAL") && u.includes("A2"))).toBe(true);
    resetSheetsFetch();
  });

  it("fallo del Sheet real devuelve error útil 502 con código, no 500 genérico", async () => {
    const saJson = await ephemeralSaJson();
    setSheetsFetch(async (url: string) => {
      if (url === "https://oauth2.googleapis.com/token") {
        return jsonResponse({ access_token: "tok-test" });
      }
      if (url.includes(":append")) {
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

