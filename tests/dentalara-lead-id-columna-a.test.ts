import { describe, expect, it, beforeEach } from "vitest";
import {
  clearDentalaraMock,
  dentalaraAdapter,
  DENTALARA_COMERCIAL_HEADER,
  DENTALARA_TAB_COMERCIAL,
  dentalaraHeaderForTab,
  leadRowToDentalaraValues,
} from "../functions/api/adapters/dentalara";
import {
  clearDentalaraSheetGidCache,
  findRowIndexById,
  resetSheetsFetch,
  setSheetsFetch,
} from "../functions/api/adapters/sheets";
import { handleLeadRequest, clearRateLimit } from "../functions/api/lead";

/**
 * BUG (evidencia Sheet real): el append del paso 1 escribía
 * FECHA+NOMBRE+MÓVIL+EMAIL pero dejaba la columna A (ID) VACÍA.
 * Causa: el lead_id se generaba/mutaba en row.lead_id DESPUÉS de
 * construir el array de valores, así que lo escrito llevaba ID "".
 * El ID es crítico: el paso 2 localiza la fila buscándolo en col A.
 *
 * Invariante que pinean estos tests:
 * lo escrito en la posición 0 === lead_id devuelto al cliente.
 */

function paso1Comercial() {
  return {
    clinic: "dentalara",
    slug: "reclutamiento-comercial",
    step: 1,
    nombre: "Ana Pérez",
    telefono: "612345678",
    email: "ana@example.com",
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
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(bin)}\n-----END PRIVATE KEY-----\n`;
  return JSON.stringify({ client_email: "test@test.iam.gserviceaccount.com", private_key: pem });
}

describe("columna A nunca vacía en paso 1 dentalara", () => {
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
        { properties: { sheetId: 22, title: "LEADS_RRHH_TCAE" } },
      ],
    };
  }

  it("serializar sin lead_id falla en voz alta en vez de escribir ID vacío", () => {
    expect(() =>
      leadRowToDentalaraValues(
        {
          nombre: "Ana",
          telefono: "612345678",
          email: "a@x.com",
          consent: true,
          clinic: "dentalara",
          utms: {},
          slug: "reclutamiento-comercial",
        },
        DENTALARA_COMERCIAL_HEADER,
        "2026-01-01T00:00:00.000Z",
      ),
    ).toThrow();
  });

  it("con lead_id, la posición 0 lleva ese ID (tab comercial)", () => {
    const values = leadRowToDentalaraValues(
      {
        nombre: "Ana",
        telefono: "612345678",
        email: "a@x.com",
        consent: true,
        clinic: "dentalara",
        utms: {},
        slug: "reclutamiento-comercial",
        lead_id: "lead_abc123",
      },
      DENTALARA_COMERCIAL_HEADER,
      "2026-01-01T00:00:00.000Z",
    );
    expect(values[0]).toBe("lead_abc123");
  });

  it("con lead_id, la posición 0 lleva ese ID (tab TCAE, triangulación)", () => {
    const header = dentalaraHeaderForTab("LEADS_RRHH_TCAE");
    const values = leadRowToDentalaraValues(
      {
        nombre: "María",
        telefono: "612345678",
        email: "m@x.com",
        consent: true,
        clinic: "dentalara",
        utms: {},
        slug: "reclutamiento-tcae",
        lead_id: "lead_xyz789",
      },
      header,
      "2026-01-01T00:00:00.000Z",
    );
    expect(values[0]).toBe("lead_xyz789");
    expect(values).toHaveLength(header.length);
  });

  it("paso 1 real: el array del append lleva en [0] el mismo lead_id devuelto", async () => {
    const saJson = await ephemeralSaJson();
    const appended: unknown[][] = [];
    setSheetsFetch(async (url: string, init?: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token") return jsonResponse({ access_token: "tok" });
      if (url.includes("/spreadsheets/") && !url.includes(":batchUpdate")) return jsonResponse(gidMetadataBoth());
      if (url.includes(":batchUpdate")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          requests: Array<{
            appendCells: { rows: Array<{ values: Array<{ userEnteredValue: { stringValue: string } }> }> };
          }>;
        };
        appended.push(body.requests[0].appendCells.rows[0].values.map((c) => c.userEnteredValue.stringValue));
        return jsonResponse({});
      }
      return jsonResponse({});
    });
    const r = await handleLeadRequest(paso1Comercial(), { GOOGLE_SA_JSON: saJson }, dentalaraAdapter);
    expect(r.status).toBe(200);
    const leadId = (r.json as { lead_id?: unknown }).lead_id;
    expect(typeof leadId).toBe("string");
    expect(appended).toHaveLength(1);
    const row = appended[0] as string[];
    expect(row[0]).not.toBe("");
    expect(row[0]).toBe(leadId);
    expect(row.slice(2, 5)).toEqual(["Ana Pérez", "+34612345678", "ana@example.com"]);
    resetSheetsFetch();
  });

  it("paso 2 sigue matcheando la fila por ese ID en columna A", async () => {
    const saJson = await ephemeralSaJson();
    const appended: string[][] = [];
    // Ronda 1: paso 1 → captura lo escrito.
    setSheetsFetch(async (url: string, init?: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token") return jsonResponse({ access_token: "tok" });
      if (url.includes("/spreadsheets/") && !url.includes(":batchUpdate")) return jsonResponse(gidMetadataBoth());
      if (url.includes(":batchUpdate")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          requests: Array<{
            appendCells: { rows: Array<{ values: Array<{ userEnteredValue: { stringValue: string } }> }> };
          }>;
        };
        appended.push(body.requests[0].appendCells.rows[0].values.map((c) => c.userEnteredValue.stringValue));
        return jsonResponse({});
      }
      return jsonResponse({});
    });
    const r1 = await handleLeadRequest(paso1Comercial(), { GOOGLE_SA_JSON: saJson }, dentalaraAdapter);
    const leadId = (r1.json as { lead_id: string }).lead_id;
    expect(appended).toHaveLength(1);

    // Ronda 2: el Sheet ahora tiene header + la fila del paso 1;
    // el lookup de columna A debe devolver la fila 2 y el batchUpdate, 200.
    let updatedStartRow = -1;
    let updatedRow: string[] = [];
    setSheetsFetch(async (url: string, init?: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token") return jsonResponse({ access_token: "tok" });
      if (url.includes("A%3AA") || url.includes("!A%3AA") || url.endsWith("A%3AA")) {
        return jsonResponse({ values: [["ID"], [leadId]] });
      }
      if (url.includes("/spreadsheets/") && !url.includes("/values/") && !url.includes(":batchUpdate")) return jsonResponse(gidMetadataBoth());
      if (url.includes(":batchUpdate")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          requests: Array<{
            updateCells: {
              range: { startRowIndex: number };
              rows: Array<{ values: Array<{ userEnteredValue: { stringValue: string } }> }>;
            };
          }>;
        };
        updatedStartRow = body.requests[0].updateCells.range.startRowIndex;
        updatedRow = body.requests[0].updateCells.rows[0].values.map((c) => c.userEnteredValue.stringValue);
        return jsonResponse({});
      }
      if (url.includes("/values/")) return jsonResponse({ values: [["ID"], [leadId]] });
      return jsonResponse({});
    });
    const found = await findRowIndexById({
      fetchFn: (await import("../functions/api/adapters/sheets")).resolveSheetsFetch(),
      accessToken: "tok",
      sheetId: "x",
      tab: DENTALARA_TAB_COMERCIAL,
      leadId,
    });
    expect(found).toBe(2);

    const r2 = await handleLeadRequest(
      {
        ...paso1Comercial(),
        step: 2,
        lead_id: leadId,
        autonomo: "Sí, estoy de alta",
        exp_venta: "1 a 3 años",
        cierre_3k: "Alguna vez",
        exp_dental: "Sí",
        exp_cierres: "No",
        motivacion: "quiero cerrar",
      },
      { GOOGLE_SA_JSON: saJson },
      dentalaraAdapter,
    );
    expect(r2.status).toBe(200);
    expect(updatedStartRow).toBe(1);
    expect(updatedRow[0]).toBe(leadId);
    resetSheetsFetch();
  });
});
