/**
 * Ground truth del destino de GOI: `LEADS`, medido en vivo el 2026-12-05.
 *
 * Las fixtures están escritas a mano a propósito: la prueba compara el adaptador
 * contra la HOJA, no contra su propia declaración. Cubre la cabecera de 34
 * columnas, las columnas que la app reclama, el ID determinista y que cada valor
 * aterrice bajo su NOMBRE en la fila 1 viva.
 */
import { afterEach, describe, expect, it } from "vitest";
import {
  GOI_CAMPAIGN_MAX_LENGTH,
  GOI_LEADS_COLUMN_WARN_KEY,
  GOI_LEADS_HEADER,
  GOI_LEADS_OWNED_COLUMNS,
  goiAdapter,
  resetGoiFetch,
  resolveGoiCampaign,
  resolveGoiLeadId,
  setGoiFetch,
} from "../functions/api/adapters/goi";
import { toColLetters, type FetchLike } from "../functions/api/adapters/sheets";
import type { LeadRow } from "../functions/api/adapters/base";

/** Fila 1 VIVA de `LEADS` (2026-12-05): 34 columnas, A..AH. */
const LIVE_LEADS_HEADER = [
  "FECHA",
  "NOMBRE",
  "TELEFONO",
  "EMAIL",
  "ORIGEN",
  "CAMPAÑA",
  "DETALLE",
  "ENVIO WHATSAPP",
  "MOTIVO DE CONSULTA",
  "INTENTO DE CONTACTO #1",
  "INTENTO DE CONTACTO #2",
  "INTENTO DE CONTACTO #3",
  "INTENTO DE CONTACTO #4",
  "FECHA CITA",
  "¿AGENDADO?",
  "RECORDATORIO 24H",
  "¿ACUDIÓ?",
  "¿COMPRÓ?",
  "¿COMPRÓ MÁS?",
  "FORMA DE PAGO",
  "OBSERVACIONES",
  "PRESUPUESTO (€)",
  "ACEPTADO (€)",
  "FACTURACIÓN (€)",
  "ESTADO",
  "ANOTACIONES",
  "",
  "ID",
  "SLUG",
  "UTM_SOURCE",
  "UTM_MEDIUM",
  "UTM_CAMPAIGN",
  "UTM_CONTENT",
  "UTM_TERM",
];

const FECHA = "2026-10-15T00:00:00.000Z";

function lead(over: Partial<LeadRow> = {}): LeadRow {
  return {
    nombre: "María López",
    telefono: "+34612345678",
    email: "maria@example.com",
    horario: "tarde",
    consent: true,
    clinic: "goi",
    slug: "implantes",
    utms: { utm_source: "meta", utm_medium: "cpc", utm_campaign: "implantes-goi" },
    ...over,
  };
}

function fnv1a64Hex(input: string): string {
  const OFF = 0xcbf29ce484222325n;
  const PR = 0x100000001b3n;
  const M = 0xffffffffffffffffn;
  let h = OFF;
  for (const ch of input) {
    h ^= BigInt(ch.codePointAt(0) ?? 0);
    h = (h * PR) & M;
  }
  return h.toString(16).padStart(16, "0");
}

async function makeSaJson(): Promise<string> {
  const kp = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const der = await crypto.subtle.exportKey("pkcs8", kp.privateKey);
  const b64 = Buffer.from(der).toString("base64");
  return JSON.stringify({
    client_email: "goi-test@proj.iam.gserviceaccount.com",
    private_key: `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----\n`,
  });
}

/** Sheets falso mínimo: token, fila 1, columnas y append. */
function fakeSheets(header: string[]) {
  const appended: string[][] = [];
  const puts: string[][] = [];
  const fetchFn: FetchLike = async (url, init) => {
    if (url === "https://oauth2.googleapis.com/token") {
      return Response.json({ access_token: "tok", expires_in: 3600 });
    }
    const method = init?.method ?? "GET";
    // Lectura del grid: cabecera + filas en UNA petición (el adaptador la usa
    // para calcular en qué fila escribe).
    const gridRange = /[?&]ranges=([^&]+)/.exec(decodeURIComponent(url))?.[1];
    if (url.includes("includeGridData") && gridRange) {
      const filas = [header, ...appended].map((cells) => ({
        values: cells.map((cell) => ({ userEnteredValue: { stringValue: cell } })),
      }));
      return Response.json({ sheets: [{ properties: { title: "LEADS" }, data: [{ rowData: filas }] }] });
    }
    if (method === "PUT") {
      const fila = (JSON.parse(String(init!.body)) as { values: string[][] }).values[0];
      // Una fila entera es el alta anclada; una celda suelta es una corrección.
      if (fila.length > 1) {
        appended.push(fila);
        return Response.json({});
      }
      puts.push(fila);
      return Response.json({});
    }
    if (url.includes(":append")) {
      appended.push((JSON.parse(String(init!.body)) as { values: string[][] }).values[0]);
      return Response.json({ updates: { updatedRange: "'LEADS'!A2:AH2" } });
    }
    const decoded = decodeURIComponent(url);
    const range = decoded.slice(decoded.lastIndexOf("!") + 1);
    const column = /^([A-Z]+):([A-Z]+)$/.exec(range);
    if (column) {
      let index = 0;
      for (const ch of column[1]) index = index * 26 + (ch.charCodeAt(0) - 64);
      return Response.json({ values: [[header[index - 1] ?? ""]] });
    }
    return Response.json({ values: header.length > 0 ? [header] : [] });
  };
  return { fetchFn, appended, puts };
}

function byName(row: string[]): Record<string, string> {
  return Object.fromEntries(LIVE_LEADS_HEADER.map((name, i) => [name, row[i] ?? ""]));
}

afterEach(() => resetGoiFetch());

describe("cabecera de LEADS medida en vivo", () => {
  it("el adaptador declara las 34 celdas byte a byte, con el hueco del dueño", () => {
    expect(GOI_LEADS_HEADER).toEqual(LIVE_LEADS_HEADER);
    expect(GOI_LEADS_HEADER).toHaveLength(34);
    expect(toColLetters(GOI_LEADS_HEADER.length)).toBe("AH");
  });

  it("la app sólo reclama columnas que la hoja tiene y ninguna de la clínica", () => {
    for (const name of GOI_LEADS_OWNED_COLUMNS) {
      expect(LIVE_LEADS_HEADER).toContain(name);
    }
    expect([...GOI_LEADS_OWNED_COLUMNS].sort()).toEqual(
      [
        "CAMPAÑA",
        "DETALLE",
        "EMAIL",
        "FECHA",
        "ID",
        "NOMBRE",
        "ORIGEN",
        "SLUG",
        "TELEFONO",
        "UTM_CAMPAIGN",
        "UTM_CONTENT",
        "UTM_MEDIUM",
        "UTM_SOURCE",
        "UTM_TERM",
      ].sort(),
    );
    for (const clinicColumn of [
      "MOTIVO DE CONSULTA",
      "ESTADO",
      "ENVIO WHATSAPP",
      "INTENTO DE CONTACTO #1",
      "¿AGENDADO?",
      "PRESUPUESTO (€)",
      "ANOTACIONES",
    ]) {
      expect(GOI_LEADS_OWNED_COLUMNS).not.toContain(clinicColumn);
    }
  });
});

describe("resolveGoiLeadId", () => {
  it("es determinista y coincide con la fórmula FNV-1a 64 documentada", () => {
    const r = lead();
    const canonical = [
      "goi-lead-v1", r.telefono, r.email ?? "", r.nombre, r.horario ?? "", r.slug ?? "", r.hijo ?? "",
    ].join("\u0000");
    expect(resolveGoiLeadId(r)).toBe(`goi-${fnv1a64Hex(canonical)}`);
    expect(resolveGoiLeadId(r)).toBe(resolveGoiLeadId(r));
  });

  it("es opaco, distinto entre contactos y respeta un lead_id explícito", () => {
    const id = resolveGoiLeadId(lead());
    expect(id).not.toContain("612345678");
    expect(id.toLowerCase()).not.toContain("maria");
    expect(resolveGoiLeadId(lead({ telefono: "+34600000000" }))).not.toBe(id);
    expect(resolveGoiLeadId(lead({ lead_id: "  lead-7  " }))).toBe("lead-7");
  });
});

describe("resolveGoiCampaign", () => {
  it("nunca lanza y devuelve '' para campañas ausentes o inválidas", () => {
    for (const utms of [{}, { utm_campaign: "" }, { utm_campaign: "   " }, { utm_campaign: 42 as unknown as string }]) {
      expect(() => resolveGoiCampaign(lead({ utms }))).not.toThrow();
      expect(resolveGoiCampaign(lead({ utms }))).toBe("");
    }
  });

  it("trunca en GOI_CAMPAIGN_MAX_LENGTH (120)", () => {
    expect(GOI_CAMPAIGN_MAX_LENGTH).toBe(120);
    expect(resolveGoiCampaign(lead({ utms: { utm_campaign: "c".repeat(120) } }))).toHaveLength(120);
    expect(resolveGoiCampaign(lead({ utms: { utm_campaign: "c".repeat(200) } }))).toBe("c".repeat(120));
  });
});

describe("alineación por nombre contra la fila 1 viva de LEADS", () => {
  it("cada valor aterriza bajo su columna y la cabecera no se reescribe", async () => {
    const sa = await makeSaJson();
    const { fetchFn, appended, puts } = fakeSheets([...LIVE_LEADS_HEADER]);
    setGoiFetch(fetchFn);

    await goiAdapter.persistLead(lead(), { GOOGLE_SA_JSON: sa });

    expect(appended).toHaveLength(1);
    expect(puts).toHaveLength(0);
    const cell = byName(appended[0]);
    expect(appended[0]).toHaveLength(34);
    expect(cell["NOMBRE"]).toBe("María López");
    expect(cell["TELEFONO"]).toBe("'+34612345678");
    expect(cell["EMAIL"]).toBe("maria@example.com");
    expect(cell["ORIGEN"]).toBe("Implantes");
    expect(cell["CAMPAÑA"]).toBe("implantes-goi");
    expect(cell["DETALLE"]).toBe("Horario: Tarde");
    expect(cell["ID"]).toMatch(/^goi-[0-9a-f]{16}$/);
    expect(cell["SLUG"]).toBe("implantes");
    expect([cell["UTM_SOURCE"], cell["UTM_MEDIUM"], cell["UTM_CAMPAIGN"]]).toEqual([
      "meta",
      "cpc",
      "implantes-goi",
    ]);
    for (const name of ["MOTIVO DE CONSULTA", "ESTADO", "ENVIO WHATSAPP", "ANOTACIONES"]) {
      expect(cell[name], name).toBe("");
    }
  });

  it("una columna ausente no aborta: se escribe el resto y se avisa", async () => {
    const sa = await makeSaJson();
    const sinOrigen = LIVE_LEADS_HEADER.filter((name) => name !== "ORIGEN");
    const { fetchFn, appended } = fakeSheets(sinOrigen);
    setGoiFetch(fetchFn);
    const warn: string[] = [];
    const original = console.warn;
    console.warn = (marker: string, missing: string[]) => {
      if (marker === GOI_LEADS_COLUMN_WARN_KEY) warn.push(...missing);
    };
    try {
      await goiAdapter.persistLead(lead(), { GOOGLE_SA_JSON: sa });
    } finally {
      console.warn = original;
    }
    expect(warn).toEqual(["ORIGEN"]);
    expect(appended).toHaveLength(1);
    expect(appended[0]).toHaveLength(sinOrigen.length);
    const cell = Object.fromEntries(sinOrigen.map((name, i) => [name, appended[0][i] ?? ""]));
    expect(cell["ORIGEN"]).toBeUndefined();
    expect(cell["NOMBRE"]).toBe("María López");
    expect(cell["CAMPAÑA"]).toBe("implantes-goi");
  });

  it("la fecha es texto de fecha (`dd/mm/yyyy hh:mm`), no un ISO", async () => {
    const sa = await makeSaJson();
    const { fetchFn, appended } = fakeSheets([...LIVE_LEADS_HEADER]);
    setGoiFetch(fetchFn);

    await goiAdapter.persistLead(lead(), { GOOGLE_SA_JSON: sa });

    expect(byName(appended[0])["FECHA"]).toMatch(/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);
    expect(byName(appended[0])["FECHA"]).not.toContain("T");
  });
});
