import { describe, expect, it, beforeEach } from "vitest";
import {
  buildDentalaraRowFormatRequest,
  applyDentalaraRowFormat,
  readDentalaraRowPattern,
  DENTALARA_LEGIBLE_MIN_FONT_SIZE,
} from "../functions/api/adapters/sheets";
import { dentalaraAdapter, DENTALARA_TAB_TCAE } from "../functions/api/adapters/dentalara";
import { resetSheetsFetch, setSheetsFetch, clearDentalaraSheetGidCache } from "../functions/api/adapters/sheets";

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
 * TAREA formato legible (evidencia Sheet real fila lead_mugf7o54352):
 * MANEJO cortado/ilegible + fondo negro. El adapter debe aplicar
 * best-effort vía batchUpdate: patrón base + wrap WRAP + vertical MIDDLE
 * + fuente legible (mínimo ~10-11pt). Fallo cosmético NUNCA rompe persist.
 */
describe("formato legible fila dentalara (batchUpdate best-effort)", () => {
  beforeEach(() => {
    resetSheetsFetch();
    clearDentalaraSheetGidCache();
  });

  it("buildDentalaraRowFormatRequest: rango correcto + wrap WRAP + MIDDLE + fuente legible", () => {
    const req = buildDentalaraRowFormatRequest({
      sheetGid: 123,
      sheetRow: 5,
      headerLength: 10,
    });
    expect(req.requests).toHaveLength(1);
    const repeat = req.requests[0].repeatCell;
    // Rango correcto: fila 5 (1-based) → startRowIndex 4, endRowIndex 5, 10 cols.
    expect(repeat.range.sheetId).toBe(123);
    expect(repeat.range.startRowIndex).toBe(4);
    expect(repeat.range.endRowIndex).toBe(5);
    expect(repeat.range.startColumnIndex).toBe(0);
    expect(repeat.range.endColumnIndex).toBe(10);
    // Wrap + alineación legible.
    expect(repeat.cell.userEnteredFormat.wrapStrategy).toBe("WRAP");
    expect(repeat.cell.userEnteredFormat.verticalAlignment).toBe("MIDDLE");
    expect(repeat.cell.userEnteredFormat.horizontalAlignment).toBe("LEFT");
    // Fuente legible: igual o mayor al patrón; mínimo documentado.
    expect(repeat.cell.userEnteredFormat.textFormat.fontSize).toBeGreaterThanOrEqual(
      DENTALARA_LEGIBLE_MIN_FONT_SIZE,
    );
    expect(repeat.fields).toContain("userEnteredFormat.wrapStrategy");
  });

  it("buildDentalaraRowFormatRequest: respeta patrón base pero sube fuente diminuta al mínimo (triangulación)", () => {
    const tiny = buildDentalaraRowFormatRequest({
      sheetGid: 1,
      sheetRow: 2,
      headerLength: 10,
      pattern: { fontSize: 8, fontFamily: "Arial" },
    });
    const fmt = tiny.requests[0].repeatCell.cell.userEnteredFormat;
    expect(fmt.textFormat.fontFamily).toBe("Arial");
    expect(fmt.textFormat.fontSize).toBeGreaterThanOrEqual(DENTALARA_LEGIBLE_MIN_FONT_SIZE);
    const big = buildDentalaraRowFormatRequest({
      sheetGid: 1,
      sheetRow: 2,
      headerLength: 10,
      pattern: { fontSize: 12 },
    });
    expect(big.requests[0].repeatCell.cell.userEnteredFormat.textFormat.fontSize).toBe(12);
  });

  it("readDentalaraRowPattern: lee patrón de fila buena vía GET solo-lectura", async () => {
    const gridData = {
      sheets: [
        {
          properties: { sheetId: 7 },
          data: [
            {
              rowData: [
                { values: [{ userEnteredFormat: { textFormat: { fontSize: 8 } } }] },
                {
                  values: [
                    {
                      userEnteredFormat: {
                        textFormat: { fontFamily: "Calibri", fontSize: 11, foregroundColor: { red: 0.1 } },
                        horizontalAlignment: "LEFT",
                        backgroundColor: { red: 1, green: 1, blue: 1 },
                      },
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };
    let gotUrl = "";
    const fetchFn = async (url: string) => {
      gotUrl = url;
      return jsonResponse(gridData);
    };
    const pattern = await readDentalaraRowPattern({ fetchFn, accessToken: "tok", sheetId: "SHEET", tab: "LEADS_RRHH_TCAE" });
    expect(gotUrl).toContain("includeGridData=true");
    expect(pattern.sheetGid).toBe(7);
    expect(pattern.fontFamily).toBe("Calibri");
    expect(pattern.fontSize).toBe(11);
  });

  it("applyDentalaraRowFormat: POST batchUpdate al rango de la fila escrita", async () => {
    const seen: Array<{ url: string; body: unknown }> = [];
    const fetchFn = async (url: string, init?: RequestInit) => {
      seen.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
      return jsonResponse({});
    };
    const ok = await applyDentalaraRowFormat({ fetchFn, accessToken: "tok", sheetId: "SHEET", sheetGid: 7, sheetRow: 3, headerLength: 10 });
    expect(ok).toBe(true);
    expect(seen).toHaveLength(1);
    expect(seen[0].url).toContain(":batchUpdate");
    const body = seen[0].body as { requests: Array<{ repeatCell: { range: Record<string, number> } }> };
    expect(body.requests[0].repeatCell.range.startRowIndex).toBe(2);
    expect(body.requests[0].repeatCell.range.endRowIndex).toBe(3);
  });

  it("fallo del batchUpdate del paso 1 → error útil, no ok silencioso", async () => {
    const saJson = await ephemeralSaJson();
    setSheetsFetch(async (url: string) => {
      if (url === "https://oauth2.googleapis.com/token") return jsonResponse({ access_token: "tok" });
      if (url.includes(":batchUpdate")) {
        return jsonResponse({ error: { status: "PERMISSION_DENIED" } }, 403);
      }
      if (url.includes("/spreadsheets/")) {
        return jsonResponse({ sheets: [{ properties: { sheetId: 7, title: DENTALARA_TAB_TCAE } }] });
      }
      return jsonResponse({ values: [] });
    });
    // El formato viaja DENTRO de la escritura: si el batch falla, el
    // persist lanza con detalle en vez de devolver ok silencioso.
    await expect(
      dentalaraAdapter.persistLead(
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
      ),
    ).rejects.toThrow("sheets_append_failed");
    resetSheetsFetch();
  });

  it("fallo del batchUpdate del paso 2 → error útil, no ok silencioso", async () => {
    const saJson = await ephemeralSaJson();
    const leadId = "lead_fmt2";
    const filaPaso1 = [leadId, "2026-09-20T10:00:00.000Z", "Prueba Borrar", "+34612345678", "p@example.com", "", "", "", "", ""];
    setSheetsFetch(async (url: string) => {
      if (url === "https://oauth2.googleapis.com/token") return jsonResponse({ access_token: "tok" });
      if (url.includes("A%3AA")) return jsonResponse({ values: [["ID"], [leadId]] });
      if (url.includes(":batchUpdate")) return jsonResponse({ error: { status: "INTERNAL" } }, 500);
      if (url.includes("/spreadsheets/")) {
        return jsonResponse({ sheets: [{ properties: { sheetId: 7, title: DENTALARA_TAB_TCAE } }] });
      }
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
});
