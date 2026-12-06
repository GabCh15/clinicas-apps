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
    setGoiFetch(async (url: string) => {
      if (url === "https://oauth2.googleapis.com/token") {
        return Response.json({ access_token: "tok", expires_in: 3600 });
      }
      if (url.includes(":append")) return Response.json({ updates: { updatedRows: 1 } });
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

  it("appends every app value in the canonical columns under the live header", async () => {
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
    let appendValues: string[] = [];
    let appendUrl = "";
    let putHeader: string[] | undefined;
    setGoiFetch(async (url: string, init?: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token") {
        return Response.json({ access_token: "tok", expires_in: 3600 });
      }
      if ((init?.method ?? "GET") === "PUT") {
        putHeader = (JSON.parse(String(init!.body)) as { values: string[][] }).values[0];
        return Response.json({});
      }
      if (url.includes(":append")) {
        appendUrl = decodeURIComponent(url);
        appendValues = (JSON.parse(String(init!.body)) as { values: string[][] }).values[0];
        return Response.json({ updates: { updatedRows: 1 } });
      }
      return Response.json({ values: [liveHeader] });
    });
    await goiAdapter.persistLead(row, { SHEET_ID_GOI: "sheet-123", GOOGLE_SA_JSON: sa });
    // La fila va a LEADS, del ancho vivo y con cada valor bajo su columna.
    expect(appendUrl).toContain("'LEADS'!A:AH:append");
    expect(appendValues).toHaveLength(34);
    expect(appendValues[liveHeader.indexOf("ORIGEN")]).toBe("Implantes");
    expect(appendValues[liveHeader.indexOf("ID")]).toMatch(/^goi-[0-9a-f]{16}$/);
    expect(appendValues[liveHeader.indexOf("UTM_SOURCE")]).toBe("meta");
    expect(appendValues[liveHeader.indexOf("UTM_MEDIUM")]).toBe("cpc");
    expect(appendValues[liveHeader.indexOf("UTM_CAMPAIGN")]).toBe("implantes-goi");
    // La cabecera del dueño nunca se reescribe.
    expect(putHeader).toBeUndefined();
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
