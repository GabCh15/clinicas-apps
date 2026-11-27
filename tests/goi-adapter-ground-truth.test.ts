/**
 * S6 regression probes — GOI adapter canonical layout (odd/tasks/goi-metricas.md).
 * Ground truth: live LEADS_IMPLANTES row 1, columns A..AC, measured 2026-10-15.
 * Independent of the adapter's own declarations (fixture is hardcoded).
 */
import { describe, expect, it } from "vitest";
import {
  GOI_CAMPAIGN_MAX_LENGTH,
  GOI_PRUEBA_HEADER,
  GOI_PRUEBA_OWNED_COLUMNS,
  GOI_SHEET_HEADER,
  WHATSAPP_LINK_FORMULA,
  leadRowToAppendValues,
  resolveGoiCampaign,
  resolveGoiLeadId,
} from "../functions/api/adapters/goi";
import {
  ensureHeaderAndAppend,
  toColLetters,
  type FetchLike,
} from "../functions/api/adapters/sheets";
import type { LeadRow } from "../functions/api/adapters/base";

const LIVE_IMPLANTES_HEADER = [
  "FECHA",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  "NOMBRE",
  "TELEFONO",
  "EMAIL",
  "INTENTO DE CONTACTO #1",
  "INTENTO DE CONTACTO #2",
  "INTENTO DE CONTACTO #3",
  "INTENTO DE CONTACTO #4",
  "ENLACE WHATSAPP",
  "ENVIO WHATSAPP",
  "FECHA CITA",
  "¿AGENDADO?",
  "RECORDATORIO DE ASISTENCIA 24H",
  "RECORDATORIO DE ASISTENCIA 3H",
  "¿ACUDIÓ?",
  "¿COMPRÓ?",
  "¿COMPRÓ MÁS?",
  "OBSERVACIONES",
  "PRESUPUESTO (€)",
  "ACEPTADO (€)",
  "FACTURACIÓN (€)",
  "ESTADO",
  "OBSERVACIONES POST PRESUPUESTO",
  "ACTUALIZACIÓN SEMANAL",
  "MOTIVO DE ACTUALIZACIÓN - ESTADO DEL CLIENTE",
  "ID",
  "UTM_SOURCE",
  "UTM_MEDIUM",
];
const CANONICAL_HEADER = [...LIVE_IMPLANTES_HEADER, "UTM_CAMPAIGN"];
const FECHA = "2026-10-15T00:00:00.000Z";

function lead(over: Partial<LeadRow> = {}): LeadRow {
  return {
    nombre: "María López",
    telefono: "+34612345678",
    email: "maria@example.com",
    horario: "tarde",
    consent: true,
    clinic: "goi",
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

describe("S6 GOI — header matches the measured live sheet", () => {
  it("declares the 29 live cells byte-for-byte, then UTM_CAMPAIGN at AD", () => {
    expect(GOI_SHEET_HEADER).toHaveLength(30);
    expect(GOI_SHEET_HEADER.slice(0, 29)).toEqual(LIVE_IMPLANTES_HEADER);
    expect(GOI_SHEET_HEADER[29]).toBe("UTM_CAMPAIGN");
  });

  it("resolves ID/UTM_* to AA..AD by name", () => {
    expect(GOI_SHEET_HEADER.slice(26)).toEqual(["ID", "UTM_SOURCE", "UTM_MEDIUM", "UTM_CAMPAIGN"]);
    expect([toColLetters(27), toColLetters(28), toColLetters(29), toColLetters(30)]).toEqual([
      "AA", "AB", "AC", "AD",
    ]);
  });
});

describe("S6 leadRowToAppendValues", () => {
  it("emits 30 cells; ID/UTM at 26..29; clinic-owned columns empty except the WhatsApp link", () => {
    const v = leadRowToAppendValues(lead(), FECHA);
    expect(v).toHaveLength(30);
    expect(v.slice(0, 5)).toEqual([FECHA, "tarde", "María López", "+34612345678", "maria@example.com"]);
    // ENLACE WHATSAPP (índice 9) es la única columna de la clínica que escribe la app.
    const clinicCols = Array(21).fill("");
    clinicCols[4] = WHATSAPP_LINK_FORMULA;
    expect(v.slice(5, 26)).toEqual(clinicCols);
    expect(v[26]).toMatch(/^goi-[0-9a-f]{16}$/);
    expect(v.slice(27)).toEqual(["meta", "cpc", "implantes-goi"]);
  });

  it("never writes clinic-owned LeadRow fields even when present", () => {
    const v = leadRowToAppendValues(
      lead({ estado: "cerrado", consulta: "x", motivacion: "y" } as Partial<LeadRow>),
      FECHA,
    );
    const clinicCols = Array(21).fill("");
    clinicCols[4] = WHATSAPP_LINK_FORMULA;
    expect(v.slice(5, 26)).toEqual(clinicCols);
  });
});

describe("S6 resolveGoiLeadId", () => {
  it("is deterministic and matches the documented FNV-1a 64 formula", () => {
    const r = lead();
    const canonical = [
      "goi-lead-v1", r.telefono, r.email ?? "", r.nombre, r.horario ?? "", r.slug ?? "", r.hijo ?? "",
    ].join("\u0000");
    expect(resolveGoiLeadId(r)).toBe(`goi-${fnv1a64Hex(canonical)}`);
    expect(resolveGoiLeadId(r)).toBe(resolveGoiLeadId(r));
  });

  it("is opaque, distinct across contacts, and honors an explicit lead_id", () => {
    const id = resolveGoiLeadId(lead());
    expect(id).not.toContain("612345678");
    expect(id.toLowerCase()).not.toContain("maria");
    expect(resolveGoiLeadId(lead({ telefono: "+34600000000" }))).not.toBe(id);
    expect(resolveGoiLeadId(lead({ lead_id: "  lead-7  " }))).toBe("lead-7");
  });
});

describe("S6 resolveGoiCampaign", () => {
  it("never throws and yields '' for missing/invalid campaigns", () => {
    for (const utms of [{}, { utm_campaign: "" }, { utm_campaign: "   " }, { utm_campaign: 42 as unknown as string }]) {
      expect(() => resolveGoiCampaign(lead({ utms }))).not.toThrow();
      expect(resolveGoiCampaign(lead({ utms }))).toBe("");
    }
  });

  it("truncates at GOI_CAMPAIGN_MAX_LENGTH (120)", () => {
    expect(GOI_CAMPAIGN_MAX_LENGTH).toBe(120);
    expect(resolveGoiCampaign(lead({ utms: { utm_campaign: "c".repeat(120) } }))).toHaveLength(120);
    expect(resolveGoiCampaign(lead({ utms: { utm_campaign: "c".repeat(200) } }))).toBe("c".repeat(120));
  });
});

describe("S6 by-name append alignment against the live 29-col header", () => {
  interface Call { url: string; method: string; body: unknown }
  function mock(liveHeader: string[][]): { fetchFn: FetchLike; calls: Call[] } {
    const calls: Call[] = [];
    const fetchFn: FetchLike = async (url, init) => {
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, method, body });
      if (method === "GET") return Response.json({ values: liveHeader });
      return Response.json({ updates: { updatedRange: "X!A2:AD2" } });
    };
    return { fetchFn, calls };
  }
  async function run(liveHeader: string[][]) {
    const { fetchFn, calls } = mock(liveHeader);
    await ensureHeaderAndAppend({
      fetchFn, accessToken: "t", sheetId: "s", tab: "LEADS_IMPLANTES",
      header: [...GOI_SHEET_HEADER], row: leadRowToAppendValues(lead(), FECHA),
    });
    const appended = (calls.find((c) => c.url.includes(":append"))!.body as { values: string[][] }).values[0];
    const put = calls.find((c) => c.method === "PUT");
    return { appended, putValues: put ? (put.body as { values: string[][] }).values[0] : undefined };
  }

  it("extends the header with UTM_CAMPAIGN and lands ID/UTM_* in AA..AD", async () => {
    const { appended, putValues } = await run([[...LIVE_IMPLANTES_HEADER]]);
    expect(appended).toHaveLength(30);
    expect(appended[26]).toMatch(/^goi-[0-9a-f]{16}$/);
    expect(appended.slice(27)).toEqual(["meta", "cpc", "implantes-goi"]);
    const clinicCols = Array(21).fill("");
    clinicCols[4] = WHATSAPP_LINK_FORMULA;
    expect(appended.slice(5, 26)).toEqual(clinicCols);
    expect(putValues).toEqual(CANONICAL_HEADER);
  });

  it("does not PUT when the header is already canonical", async () => {
    const { putValues } = await run([[...CANONICAL_HEADER]]);
    expect(putValues).toBeUndefined();
  });
});

/**
 * `LEADS_PRUEBA` row 1, read live: 35 cells, A..AI. Kept independent of the
 * adapter's own declaration on purpose — the adapter is compared against this
 * hardcoded fixture, not against itself.
 *
 * The reminders are `RECORDATORIO DE ASISTENCIA 1/2`, NOT the `24H`/`3H` of the
 * campaign tabs, and there is no `MOTIVO DE ACTUALIZACIÓN - ESTADO DEL CLIENTE`:
 * that is why every value is placed by column NAME.
 */
const LIVE_PRUEBA_HEADER = [
  "FECHA",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  "NOMBRE",
  "TELEFONO",
  "EMAIL",
  "QUÉ PIDE",
  "CAMPAÑA",
  "DETALLE",
  "INTENTO DE CONTACTO #1",
  "INTENTO DE CONTACTO #2",
  "INTENTO DE CONTACTO #3",
  "INTENTO DE CONTACTO #4",
  "ENLACE WHATSAPP",
  "ENVIO WHATSAPP",
  "FECHA CITA",
  "¿AGENDADO?",
  "RECORDATORIO DE ASISTENCIA 1",
  "RECORDATORIO DE ASISTENCIA 2",
  "¿ACUDIÓ?",
  "¿COMPRÓ?",
  "¿COMPRÓ MÁS?",
  "OBSERVACIONES",
  "PRESUPUESTO (€)",
  "ACEPTADO (€)",
  "FACTURACIÓN (€)",
  "ESTADO",
  "OBSERVACIONES POST PRESUPUESTO",
  "ACTUALIZACIÓN SEMANAL",
  "ID",
  "SLUG",
  "UTM_SOURCE",
  "UTM_MEDIUM",
  "UTM_CAMPAIGN",
  "UTM_CONTENT",
  "UTM_TERM",
];

describe("LEADS_PRUEBA — declared header matches the measured live tab", () => {
  it("declares the 35 live cells byte-for-byte (A..AI)", () => {
    expect(GOI_PRUEBA_HEADER).toEqual(LIVE_PRUEBA_HEADER);
    expect(GOI_PRUEBA_HEADER).toHaveLength(35);
    expect(toColLetters(GOI_PRUEBA_HEADER.length)).toBe("AI");
  });

  it("claims only columns that the live header really has", () => {
    // Every column the app writes exists in the live tab: nothing is dropped
    // silently and nothing is written into a column the clinic owns.
    for (const name of GOI_PRUEBA_OWNED_COLUMNS) {
      expect(LIVE_PRUEBA_HEADER).toContain(name);
    }
    expect(GOI_PRUEBA_OWNED_COLUMNS).toEqual([
      "FECHA",
      "NOMBRE",
      "TELEFONO",
      "EMAIL",
      "QUÉ PIDE",
      "CAMPAÑA",
      "DETALLE",
      "ENLACE WHATSAPP",
      "ESTADO",
      "ID",
      "SLUG",
      "UTM_SOURCE",
      "UTM_MEDIUM",
      "UTM_CAMPAIGN",
      "UTM_CONTENT",
      "UTM_TERM",
    ]);
    // No clinic-owned column is ever claimed by the app.
    for (const clinicColumn of [
      "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
      "ENVIO WHATSAPP",
      "¿AGENDADO?",
      "PRESUPUESTO (€)",
      "ACTUALIZACIÓN SEMANAL",
    ]) {
      expect(GOI_PRUEBA_OWNED_COLUMNS).not.toContain(clinicColumn);
    }
  });
});
