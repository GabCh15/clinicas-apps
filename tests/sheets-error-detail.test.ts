import { beforeEach, describe, expect, it } from "vitest";
import {
  clearDentalaraSheetGidCache,
  ensureHeaderAndAppend,
  requestAccessToken,
  resetSheetsFetch,
  resolveSheetsFetch,
  setSheetsFetch,
} from "../functions/api/adapters/sheets";
import { clearDentalaraMock, dentalaraAdapter } from "../functions/api/adapters/dentalara";
import { clearRateLimit, handleLeadRequest } from "../functions/api/lead";

const HEADER = ["ID", "FECHA", "NOMBRE"];

/** Google 403 real observado en el Sheet dentalara (solo code+status, sin PII). */
function googleErrorResponse(status: number, statusEnum: string): Response {
  return new Response(
    JSON.stringify({
      error: { code: status, message: "The caller does not have permission", status: statusEnum },
    }),
    { status },
  );
}

/** SA JSON efímero con clave RSA real (firma JWT de verdad, red mockeada). */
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

describe("sheets propaga el detalle de Google sin secretos (RED→GREEN)", () => {
  beforeEach(() => {
    resetSheetsFetch();
    clearRateLimit();
    clearDentalaraMock();
    clearDentalaraSheetGidCache();
  });

  it("append 403 PERMISSION_DENIED → error con código+status de Google", async () => {
    setSheetsFetch(async (url: string, init?: RequestInit) => {
      if ((init?.method ?? "GET") === "GET") return Response.json({ values: [HEADER] });
      if (url.includes(":append")) return googleErrorResponse(403, "PERMISSION_DENIED");
      return Response.json({});
    });
    await expect(
      ensureHeaderAndAppend({
        fetchFn: resolveSheetsFetch(),
        accessToken: "tok",
        sheetId: "s",
        tab: "T",
        header: HEADER,
        row: ["1", "f", "n"],
      }),
    ).rejects.toThrow("sheets_append_failed:403:PERMISSION_DENIED");
  });

  it("triangula: append 404 con body no-JSON → solo código HTTP, sin fugas", async () => {
    setSheetsFetch(async (url: string, init?: RequestInit) => {
      if ((init?.method ?? "GET") === "GET") return Response.json({ values: [HEADER] });
      if (url.includes(":append"))
        return new Response("<html>no-json con ana@example.com y 612345678 dentro</html>", {
          status: 404,
        });
      return Response.json({});
    });
    try {
      await ensureHeaderAndAppend({
        fetchFn: resolveSheetsFetch(),
        accessToken: "tok",
        sheetId: "s",
        tab: "T",
        header: HEADER,
        row: ["1", "f", "n"],
      });
      expect.unreachable();
    } catch (e) {
      expect(String(e)).toContain("sheets_append_failed:404");
      expect(String(e)).not.toContain("ana@example.com");
      expect(String(e)).not.toContain("612345678");
    }
  });

  it("token non-2xx propaga el status sin cuerpo", async () => {
    setSheetsFetch(async () => new Response("bad", { status: 401 }));
    await expect(requestAccessToken(resolveSheetsFetch(), "jwt")).rejects.toThrow(
      "sheets_token_failed:401",
    );
  });

  it("paso 1 dentalara con 403 real responde 502 con el detalle para diagnóstico", async () => {
    const saJson = await ephemeralSaJson();
    setSheetsFetch(async (url: string, init?: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token")
        return Response.json({ access_token: "tok-test" });
      if (url.includes(":batchUpdate")) return googleErrorResponse(403, "PERMISSION_DENIED");
      if ((init?.method ?? "GET") === "GET") {
        return Response.json({ sheets: [{ properties: { sheetId: 22, title: "LEADS_RRHH_TCAE" } }] });
      }
      return Response.json({});
    });
    const r = await handleLeadRequest(
      {
        clinic: "dentalara",
        slug: "reclutamiento-tcae",
        step: 1,
        nombre: "Test User",
        telefono: "600000000",
        email: "t@example.com",
        consent: true as const,
      },
      { GOOGLE_SA_JSON: saJson },
      dentalaraAdapter,
    );
    expect(r.status).toBe(502);
    expect(r.json).toEqual({
      ok: false,
      error: "sheets_append_failed:403:PERMISSION_DENIED",
    });
  });
});
