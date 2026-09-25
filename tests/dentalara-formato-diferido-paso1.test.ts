import { describe, expect, it, beforeEach } from "vitest";
import { resetSheetsFetch, setSheetsFetch, clearAccessTokenCache } from "../functions/api/adapters/sheets";
import { dentalaraAdapter, takePendingDentalaraFormatTask } from "../functions/api/adapters/dentalara";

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
 * OPTIMIZACIÓN prod (demora "Siguiente" paso 1): el formateo cosmético
 * sale del camino crítico también en el paso 1. El persist resuelve
 * tras el APPEND confirmado; el formato va por detrás vía tarea
 * diferida (el endpoint la enchufa a waitUntil cuando existe, si no
 * se omite en caliente). Un fallo del formato no rompe el {ok, lead_id}.
 */
describe("formato diferido fuera del camino crítico (paso 1)", () => {
  beforeEach(() => {
    resetSheetsFetch();
    clearAccessTokenCache();
    takePendingDentalaraFormatTask();
  });

  it("el persist del paso 1 resuelve tras el APPEND sin llamar al formato", async () => {
    const saJson = await ephemeralSaJson();
    const seen: string[] = [];
    setSheetsFetch(async (url: string, init?: RequestInit) => {
      seen.push(`${init?.method ?? "GET"} ${url}`);
      if (url === "https://oauth2.googleapis.com/token") return jsonResponse({ access_token: "tok" });
      if (url.includes(":append")) return jsonResponse({ updates: { updatedRange: "LEADS_RRHH_TCAE!A2:J2" } });
      return jsonResponse({ values: [] });
    });
    const res = await dentalaraAdapter.persistLead(
      {
        nombre: "Prueba Borrar",
        telefono: "612345678",
        email: "p@example.com",
        consent: true,
        clinic: "dentalara",
        utms: {},
        slug: "reclutamiento-tcae",
        step: 1,
      } as never,
      { GOOGLE_SA_JSON: saJson },
    );
    expect(res).toBeUndefined();
    // Camino crítico: token + GET header + APPEND. Ni rastro del formato.
    expect(seen.some((s) => s.includes(":batchUpdate"))).toBe(false);
    expect(seen.some((s) => s.includes("includeGridData"))).toBe(false);
    expect(seen.some((s) => s.includes(":append"))).toBe(true);
    // La tarea diferida queda encolada para waitUntil.
    expect(takePendingDentalaraFormatTask()).not.toBeNull();
    resetSheetsFetch();
  });

  it("un fallo del formato diferido del paso 1 no rompe el ok (triangulación)", async () => {
    const saJson = await ephemeralSaJson();
    setSheetsFetch(async (url: string, init?: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token") return jsonResponse({ access_token: "tok" });
      if (url.includes(":append")) return jsonResponse({ updates: { updatedRange: "LEADS_RRHH_TCAE!A2:J2" } });
      if (url.includes(":batchUpdate")) return jsonResponse({ error: { status: "INTERNAL" } }, 500);
      return jsonResponse({ values: [] });
    });
    const res = await dentalaraAdapter.persistLead(
      {
        nombre: "Prueba Borrar",
        telefono: "612345678",
        email: "p@example.com",
        consent: true,
        clinic: "dentalara",
        utms: {},
        slug: "reclutamiento-tcae",
        step: 1,
      } as never,
      { GOOGLE_SA_JSON: saJson },
    );
    expect(res).toBeUndefined();
    const task = takePendingDentalaraFormatTask();
    expect(task).not.toBeNull();
    await expect(task!()).resolves.toBe(false);
    resetSheetsFetch();
  });
});
