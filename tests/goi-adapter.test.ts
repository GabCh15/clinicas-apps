import { afterEach, describe, expect, it } from "vitest";
import { goiAdapter, resetGoiFetch, setGoiFetch } from "../functions/api/adapters/goi";

const row = {
  nombre: "María López",
  telefono: "+34612345678",
  email: "maria@example.com",
  horario: "tarde" as const,
  consent: true as const,
  clinic: "goi",
  utms: { utm_source: "meta" },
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
    ).resolves.toBeUndefined();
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
