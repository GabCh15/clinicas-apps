import { describe, expect, it, beforeEach } from "vitest";
import {
  resetSheetsFetch,
  setSheetsFetch,
  clearAccessTokenCache,
  requestAccessTokenCached,
} from "../functions/api/adapters/sheets";
import {
  dentalaraAdapter,
  takePendingDentalaraFormatTask,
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

/**
 * OPTIMIZACIÓN prod (demora ENVIAR paso 2 → /gracias-reclutamiento):
 * el formateo cosmético sale del camino crítico. El persist del paso 2
 * resuelve tras el UPDATE; el formato va por detrás vía tarea diferida
 * (el endpoint la enchufa a waitUntil cuando existe). Un fallo del
 * formato sigue sin romper el ok.
 */
describe("formato diferido fuera del camino crítico (paso 2)", () => {
  beforeEach(() => {
    resetSheetsFetch();
    clearAccessTokenCache();
    // Drena cualquier tarea pendiente de un test anterior.
    takePendingDentalaraFormatTask();
  });

  it("el persist del paso 2 resuelve tras el UPDATE sin llamar al formato", async () => {
    const saJson = await ephemeralSaJson();
    const leadId = "lead_diferido_1";
    const filaPaso1 = [leadId, "2026-09-20T10:00:00.000Z", "Prueba Borrar", "+34612345678", "p@example.com", "", "", "", "", ""];
    const seen: string[] = [];
    setSheetsFetch(async (url: string, init?: RequestInit) => {
      seen.push(`${init?.method ?? "GET"} ${url}`);
      if (url === "https://oauth2.googleapis.com/token") return jsonResponse({ access_token: "tok" });
      if (url.includes("A%3AA")) return jsonResponse({ values: [["ID"], [leadId]] });
      if ((init?.method ?? "GET") === "PUT") return jsonResponse({});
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
      } as never,
      { GOOGLE_SA_JSON: saJson },
    );
    expect(res).toBeUndefined();
    // Camino crítico: token + GET fila + UPDATE. Ni rastro del formato.
    expect(seen.some((s) => s.includes(":batchUpdate"))).toBe(false);
    expect(seen.some((s) => s.includes("includeGridData"))).toBe(false);
    expect(seen.filter((s) => s.includes("PUT")).length).toBe(1);
    resetSheetsFetch();
  });

  it("la tarea diferida aplica el formato por detrás (triangulación: batchUpdate al rango)", async () => {
    const saJson = await ephemeralSaJson();
    const leadId = "lead_diferido_2";
    const filaPaso1 = [leadId, "2026-09-20T10:00:00.000Z", "Prueba Borrar", "+34612345678", "p@example.com", "", "", "", "", ""];
    const seen: Array<{ url: string; method: string }> = [];
    setSheetsFetch(async (url: string, init?: RequestInit) => {
      seen.push({ url, method: init?.method ?? "GET" });
      if (url === "https://oauth2.googleapis.com/token") return jsonResponse({ access_token: "tok" });
      if (url.includes("A%3AA")) return jsonResponse({ values: [["ID"], [leadId]] });
      if (url.includes("includeGridData")) {
        return jsonResponse({ sheets: [{ properties: { sheetId: 7 }, data: [{ rowData: [{}, {}] }] }] });
      }
      if (url.includes(":batchUpdate")) return jsonResponse({});
      if ((init?.method ?? "GET") === "PUT") return jsonResponse({});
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
        titulacion: "Sí",
      } as never,
      { GOOGLE_SA_JSON: saJson },
    );
    const task = takePendingDentalaraFormatTask();
    expect(task).not.toBeNull();
    const before = seen.filter((s) => s.url.includes(":batchUpdate")).length;
    expect(before).toBe(0);
    await task!();
    expect(seen.filter((s) => s.url.includes(":batchUpdate")).length).toBe(1);
    // La cola queda drenada: segunda toma devuelve null.
    expect(takePendingDentalaraFormatTask()).toBeNull();
    resetSheetsFetch();
  });

  it("un fallo del formato diferido no rompe el ok", async () => {
    const saJson = await ephemeralSaJson();
    const leadId = "lead_diferido_3";
    const filaPaso1 = [leadId, "2026-09-20T10:00:00.000Z", "Prueba Borrar", "+34612345678", "p@example.com", "", "", "", "", ""];
    setSheetsFetch(async (url: string, init?: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token") return jsonResponse({ access_token: "tok" });
      if (url.includes("A%3AA")) return jsonResponse({ values: [["ID"], [leadId]] });
      if (url.includes(":batchUpdate")) return jsonResponse({ error: { status: "INTERNAL" } }, 500);
      if ((init?.method ?? "GET") === "PUT") return jsonResponse({});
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
      } as never,
      { GOOGLE_SA_JSON: saJson },
    );
    expect(res).toBeUndefined();
    const task = takePendingDentalaraFormatTask();
    expect(task).not.toBeNull();
    await expect(task!()).resolves.toBe(false);
    resetSheetsFetch();
  });

  it("requestAccessTokenCached reutiliza el token en el isolate (triangulación: expiración refetch)", async () => {
    let calls = 0;
    const fetchFn = async () => {
      calls += 1;
      return jsonResponse({ access_token: `tok-${calls}` });
    };
    const first = await requestAccessTokenCached(fetchFn, "jwt-1");
    const second = await requestAccessTokenCached(fetchFn, "jwt-1");
    expect(first).toBe("tok-1");
    expect(second).toBe("tok-1");
    expect(calls).toBe(1);
    // JWT distinto → token distinto (caché keyed por jwt).
    const third = await requestAccessTokenCached(fetchFn, "jwt-2");
    expect(third).toBe("tok-2");
    expect(calls).toBe(2);
  });
});
