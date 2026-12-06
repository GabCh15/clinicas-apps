import { afterEach, describe, expect, it } from "vitest";
import { goiAdapter, GOI_LEADS_HEADER, resetGoiFetch, setGoiFetch } from "../functions/api/adapters/goi";

const row = {
  nombre: "María López",
  telefono: "+34612345678",
  email: "maria@example.com",
  horario: "tarde" as const,
  consent: true as const,
  clinic: "goi",
  slug: "implantes" as const,
  utms: { utm_source: "meta", utm_medium: "cpc", utm_campaign: "implantes-goi" },
};

describe("goiAdapter", () => {
  afterEach(() => resetGoiFetch());

  it("persists via injected sheets fetch when SHEET_ID_GOI comes from env", async () => {
    const kp = await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"],
    );
    const der = await crypto.subtle.exportKey("pkcs8", kp.privateKey);
    const b64 = Buffer.from(der).toString("base64");
    const sa = JSON.stringify({
      client_email: "test@proj.iam.gserviceaccount.com",
      private_key: `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----\n`,
    });
    setGoiFetch(async (url: string, init?: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token") {
        return Response.json({ access_token: "tok", expires_in: 3600 });
      }
      // Lectura del grid: la cabecera viva y las filas, en una petición.
      if (url.includes("includeGridData")) {
        return Response.json({
          sheets: [
            {
              properties: { title: "LEADS" },
              data: [
                {
                  rowData: [
                    { values: GOI_LEADS_HEADER.map((cell) => ({ userEnteredValue: { stringValue: cell } })) },
                  ],
                },
              ],
            },
          ],
        });
      }
      if ((init?.method ?? "GET") === "PUT") return Response.json({});
      return Response.json({ values: [["fecha"]] });
    });
    await expect(
      goiAdapter.persistLead(row, { SHEET_ID_GOI: "sheet-123", GOOGLE_SA_JSON: sa }),
    ).resolves.toEqual({ id: expect.stringMatching(/^goi-[0-9a-f]{16}$/) });
  });

  it("throws a PII-free error when the secret is missing", async () => {
    // SHEET_ID vive en código (GOI_SHEET_ID_DEFAULT): sin env solo falta la SA.
    await expect(goiAdapter.persistLead(row, {})).rejects.toThrow(/GOOGLE_SA_JSON/);
    try {
      await goiAdapter.persistLead(row, {});
    } catch (e) {
      expect(String(e)).not.toContain("612345678");
    }
  });

  it("writes every app value anchored in A under the live header", async () => {
    const kp = await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"],
    );
    const der = await crypto.subtle.exportKey("pkcs8", kp.privateKey);
    const b64 = Buffer.from(der).toString("base64");
    const sa = JSON.stringify({
      client_email: "test@proj.iam.gserviceaccount.com",
      private_key: `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----\n`,
    });
    // Fila 1 viva de LEADS: 34 columnas, A..AH.
    const liveHeader = GOI_LEADS_HEADER;
    const filas: string[][] = [];
    let anchoredRange = "";
    let anchoredValues: string[] = [];
    let appendValues: string[] = [];
    let headerPut: string[] | undefined;
    setGoiFetch(async (url: string, init?: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token") {
        return Response.json({ access_token: "tok", expires_in: 3600 });
      }
      const decoded = decodeURIComponent(url);
      const gridRange = /[?&]ranges=([^&]+)/.exec(decoded)?.[1];
      if (decoded.includes("includeGridData") && gridRange) {
        const rowData = [liveHeader, ...filas].map((cells) => ({
          values: cells.map((cell) => ({ userEnteredValue: { stringValue: cell } })),
        }));
        return Response.json({ sheets: [{ properties: { title: "LEADS" }, data: [{ rowData }] }] });
      }
      if ((init?.method ?? "GET") === "PUT") {
        const rango = decoded.slice(decoded.indexOf("/values/") + "/values/".length).split("?")[0] ?? "";
        const fila = (JSON.parse(String(init!.body)) as { values: string[][] }).values[0];
        // Fila entera sobre `A{n}` = el alta anclada; una celda o la fila 1 = otra escritura.
        if (fila.length > 1 && /^'LEADS'!A\d+/.test(rango)) {
          anchoredRange = rango;
          anchoredValues = fila;
          filas.push(fila);
          return Response.json({});
        }
        headerPut = fila;
        return Response.json({});
      }
      if (url.includes(":append")) {
        appendValues = (JSON.parse(String(init!.body)) as { values: string[][] }).values[0];
        return Response.json({ updates: { updatedRows: 1 } });
      }
      return Response.json({ values: [liveHeader] });
    });
    await goiAdapter.persistLead(row, { SHEET_ID_GOI: "sheet-123", GOOGLE_SA_JSON: sa });
    // La fila va a LEADS, ANCLADA en la columna A de la fila calculada, del
    // ancho vivo y con cada valor bajo su columna. Nada de `:append`.
    expect(anchoredRange).toBe("'LEADS'!A2:AH2");
    expect(appendValues).toEqual([]);
    expect(anchoredValues).toHaveLength(34);
    expect(anchoredValues[liveHeader.indexOf("ORIGEN")]).toBe("Implantes");
    expect(anchoredValues[liveHeader.indexOf("ID")]).toMatch(/^goi-[0-9a-f]{16}$/);
    expect(anchoredValues[liveHeader.indexOf("UTM_SOURCE")]).toBe("meta");
    expect(anchoredValues[liveHeader.indexOf("UTM_MEDIUM")]).toBe("cpc");
    expect(anchoredValues[liveHeader.indexOf("UTM_CAMPAIGN")]).toBe("implantes-goi");
    // La cabecera del dueño nunca se reescribe.
    expect(headerPut).toBeUndefined();
  });

  it("no-ops without touching Google when SHEETS_MOCK=1 (local/dev)", async () => {
    let calls = 0;
    setGoiFetch(async () => {
      calls += 1;
      return Response.json({});
    });
    await expect(goiAdapter.persistLead(row, { SHEETS_MOCK: "1" })).resolves.toBeUndefined();
    expect(calls).toBe(0);
  });
});
