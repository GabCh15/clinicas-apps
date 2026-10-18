import { afterEach, describe, expect, it } from "vitest";
import {
  SANCHEZ_IMPLANTES_HEADER,
  SANCHEZ_RAW_HEADER,
  SANCHEZ_RAW_TAB,
  SANCHEZ_TAB_IMPLANTES,
  leadRowToImplantesValues,
  leadRowToRawValues,
  resetSanchezFetch,
  resolveSanchezTab,
  sanchezArranzAdapter,
  setSanchezFetch,
} from "../functions/api/adapters/sanchez-arranz";
import type { LeadRow } from "../functions/api/adapters/base";

/**
 * Ground truth: live row 1 of the real `LEADS IMPLANTES` tab (23 columns
 * A..W), read 2026-10-18. A..E are the app-owned identity prefix; F..W are
 * the clinic's working block (call attempts, status, budget, notes) and the
 * app must never write, read or extend them.
 */
const LIVE_IMPLANTES_ROW_1 = [
  "FECHA ENTRADA",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
  "INTENTO CONTACTO #1",
  "INTENTO CONTACTO #2",
  "INTENTO CONTACTO #3",
  "ENLACE WHATSAPP",
  "FECHA CITA",
  "¿ AGENDADO ?",
  "¿ ACUDIÓ ?",
  "¿ COMPRÓ ?",
  "¿ COMPRÓ MÁS ?",
  "OBSERVACIONES",
  "PRESUPUESTO (€)",
  "ACEPTADO (€)",
  "FACTURACIÓN (€)",
  "ESTADO",
  "OBSERVACIONES POST PRESUPUESTO",
  "ACTUALIZACIÓN SEMANAL",
  "",
  "MOTIVO DE ACTUALIZACIÓN - ESTADO DEL CLIENTE",
];

const APP_PREFIX_LENGTH = 5;
const LIVE_ROW_WIDTH = 23;

const row: LeadRow = {
  nombre: "Ana Ruiz",
  telefono: "+34612345678",
  email: "ana@example.com",
  slug: "lp-a2",
  consulta: "Implante unitario",
  situacion: "Me falta un diente",
  documento: "DNI",
  consent: true,
  clinic: "sanchez-arranz",
  utms: { utm_source: "meta" },
};

async function makeSaJson(): Promise<string> {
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
  const pem = `-----BEGIN PRIVATE KEY-----\n${b64.match(/.{1,64}/g)!.join("\n")}\n-----END PRIVATE KEY-----\n`;
  return JSON.stringify({
    client_email: "test@proj.iam.gserviceaccount.com",
    private_key: pem,
  });
}

interface Call {
  url: string;
  init?: RequestInit;
}

/** Fetch seam: the implantes tab answers the LIVE row 1; LEADS answers its raw header. */
function mockFetch() {
  const calls: Call[] = [];
  const bodies: Array<{ url: string; values: string[][] }> = [];
  const fn = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (url === "https://oauth2.googleapis.com/token") {
      return Response.json({ access_token: "tok-test", expires_in: 3600 });
    }
    if (url.includes("/values/") && (init?.method ?? "GET") === "GET") {
      const range = decodeURIComponent(url.split("/values/")[1] ?? "");
      const tab = range.split("!")[0].replace(/^'|'$/g, "");
      const live = tab.includes("IMPLANTES") ? LIVE_IMPLANTES_ROW_1 : SANCHEZ_RAW_HEADER;
      return Response.json({ values: [live] });
    }
    if ((init?.method ?? "GET") === "PUT") return Response.json({});
    if (url.includes(":append")) {
      const parsed = JSON.parse(String(init?.body)) as { values: string[][] };
      bodies.push({ url, values: parsed.values });
      return Response.json({ updates: { updatedRows: 1 } });
    }
    return Response.json({});
  };
  setSanchezFetch(fn);
  return { calls, bodies };
}

describe("sanchez implantes ground truth (live LEADS IMPLANTES row 1)", () => {
  afterEach(() => resetSanchezFetch());

  it("tab name is the real one (space, no underscore)", () => {
    expect(SANCHEZ_TAB_IMPLANTES).toBe("LEADS IMPLANTES");
  });

  it("header is the app-owned prefix, verbatim from the live row 1", () => {
    expect(SANCHEZ_IMPLANTES_HEADER).toEqual([
      "FECHA ENTRADA",
      "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
      "NOMBRE",
      "MÓVIL",
      "EMAIL",
    ]);
    expect(SANCHEZ_IMPLANTES_HEADER).toEqual(LIVE_IMPLANTES_ROW_1.slice(0, APP_PREFIX_LENGTH));
  });

  it("leadRowToImplantesValues: 5 values in prefix order (documento/slug stay in LEADS)", () => {
    expect(leadRowToImplantesValues(row, "2026-10-18T00:00:00.000Z")).toEqual([
      "2026-10-18T00:00:00.000Z",
      "Implante unitario",
      "Ana Ruiz",
      "+34612345678",
      "ana@example.com",
    ]);
  });

  it("leadRowToImplantesValues: situacion-only falls back to motivo; absent email → ''", () => {
    const situacionOnly = { ...row, consulta: undefined, email: undefined };
    expect(leadRowToImplantesValues(situacionOnly, "f")).toEqual([
      "f",
      "Me falta un diente",
      "Ana Ruiz",
      "+34612345678",
      "",
    ]);
    const neither = { ...row, consulta: undefined, situacion: undefined };
    expect(leadRowToImplantesValues(neither, "f")).toEqual([
      "f",
      "",
      "Ana Ruiz",
      "+34612345678",
      "ana@example.com",
    ]);
  });

  it("resolveSanchezTab routes every implantes slug to the real tab", () => {
    for (const slug of [
      "implantes",
      "lp-a1",
      "lp-a2",
      "lp-a3",
      "lp-a4",
      "lp-a1-no-esperes-a-que-empeore",
      "lp-a2-vuelve-a-sonreir",
      "lp-a3-solucion-rapida",
      "lp-a4-especialista-que-acompana",
    ]) {
      expect(resolveSanchezTab({ slug })).toBe("LEADS IMPLANTES");
    }
  });

  it("appends to 'LEADS IMPLANTES' one row of 23 values with A..E filled and F..W empty", async () => {
    const sa = await makeSaJson();
    const { calls, bodies } = mockFetch();
    await sanchezArranzAdapter.persistLead(row, {
      SHEET_ID_SANCHEZ_ARRANZ: "sheet-1",
      GOOGLE_SA_JSON: sa,
    });

    const appends = calls.filter((c) => c.url.includes(":append"));
    expect(appends).toHaveLength(2); // familia + LEADS bruta
    const familyAppend = appends.find((c) =>
      c.url.includes(encodeURIComponent("'LEADS IMPLANTES'")),
    );
    expect(familyAppend).toBeDefined();
    expect(familyAppend!.url).not.toContain("LEADS_IMPLANTES");

    const family = bodies.find((b) => b.url === familyAppend!.url);
    expect(family).toBeDefined();
    expect(family!.values).toHaveLength(1);
    const values = family!.values[0];
    expect(values).toHaveLength(LIVE_ROW_WIDTH);
    expect(values[0]).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(values.slice(1, APP_PREFIX_LENGTH)).toEqual([
      "Implante unitario",
      "Ana Ruiz",
      "+34612345678",
      "ana@example.com",
    ]);
    // F..W (the clinic's working block) stays untouched.
    expect(values.slice(APP_PREFIX_LENGTH)).toEqual(Array(LIVE_ROW_WIDTH - APP_PREFIX_LENGTH).fill(""));
  });

  it("never rewrites the header: all 5 declared names already exist in the live row 1", async () => {
    const sa = await makeSaJson();
    const { calls } = mockFetch();
    await sanchezArranzAdapter.persistLead(row, {
      SHEET_ID_SANCHEZ_ARRANZ: "sheet-1",
      GOOGLE_SA_JSON: sa,
    });
    expect(calls.some((c) => (c.init?.method ?? "GET") === "PUT")).toBe(false);
  });

  it("raw dual-write still appends the full LEADS row with slug and documento", async () => {
    const sa = await makeSaJson();
    const { calls, bodies } = mockFetch();
    await sanchezArranzAdapter.persistLead(row, {
      SHEET_ID_SANCHEZ_ARRANZ: "sheet-1",
      GOOGLE_SA_JSON: sa,
    });
    const rawAppend = calls.find((c) =>
      c.url.includes(`${encodeURIComponent("'LEADS'")}:append`),
    );
    expect(rawAppend).toBeDefined();
    expect(SANCHEZ_RAW_TAB).toBe("LEADS");
    const raw = bodies.find((b) => b.url === rawAppend!.url);
    expect(raw).toBeDefined();
    expect(raw!.values[0]).toEqual(
      leadRowToRawValues(row, raw!.values[0][0]),
    );
    expect(raw!.values[0]).toHaveLength(SANCHEZ_RAW_HEADER.length);
    expect(raw!.values[0][4]).toBe("lp-a2");
    expect(raw!.values[0][6]).toBe("DNI");
  });
});
