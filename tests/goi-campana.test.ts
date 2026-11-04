import { describe, expect, it } from "vitest";
import { collectUtms } from "../src/lib/lead";
import { validateLead } from "../functions/api/_lib/validate";
import {
  GOI_SHEET_HEADER,
  WHATSAPP_LINK_FORMULA,
  leadRowToAppendValues,
  resolveGoiCampaign,
  resolveGoiLeadId,
} from "../functions/api/adapters/goi";
import type { LeadRow } from "../functions/api/adapters/base";

/**
 * Fila 1 VIVA de LEADS_IMPLANTES (medida 2026-10-15, columnas A..AC, 29
 * columnas). Es la cabecera real HOY: sin `NOMBRE Y EDAD DEL NIÑO`, con 4
 * columnas INTENTO y `MOTIVO DE ACTUALIZACIÓN - ESTADO DEL CLIENTE`. El adapter debe
 * declararla exacta + `UTM_CAMPAIGN` al final (AD) para que la alineación
 * por nombre de `ensureHeaderAndAppend` coloque ID/UTM_* en su columna.
 */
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

/** Cabecera canónica completa: vivo + UTM_CAMPAIGN como última columna (AD). */
const CANONICAL_HEADER = [...LIVE_IMPLANTES_HEADER, "UTM_CAMPAIGN"];

/** Índices 0-based resueltos por nombre (nunca por posición de un valor). */
const ID_IDX = GOI_SHEET_HEADER.indexOf("ID");
const SOURCE_IDX = GOI_SHEET_HEADER.indexOf("UTM_SOURCE");
const MEDIUM_IDX = GOI_SHEET_HEADER.indexOf("UTM_MEDIUM");
const CAMPAIGN_IDX = GOI_SHEET_HEADER.indexOf("UTM_CAMPAIGN");

function goiRow(overrides: Partial<LeadRow> = {}): LeadRow {
  return {
    nombre: "Ana Ruiz",
    telefono: "+34612345678",
    email: "ana@example.com",
    horario: "manana",
    consent: true,
    clinic: "goi",
    utms: {},
    ...overrides,
  };
}

describe("GOI CAMPAÑA (utm_campaign attribution)", () => {
  it("parses utm_campaign from a query with multiple params", () => {
    expect(collectUtms("?utm_source=meta&utm_medium=cpc&utm_campaign=jornada-imp")).toEqual({
      utm_source: "meta",
      utm_medium: "cpc",
      utm_campaign: "jornada-imp",
    });
  });

  it("returns empty utms when the query has no utm params", () => {
    expect(collectUtms("?foo=1&bar=2")).toEqual({});
    expect(collectUtms("")).toEqual({});
  });

  it("decodes url-encoded campaign values", () => {
    const utms = collectUtms("?utm_campaign=jornada%20implantes%202026");
    expect(resolveGoiCampaign({ ...goiRow(), utms })).toBe("jornada implantes 2026");
  });

  it("resolves the campaign from row.utms with trim", () => {
    expect(resolveGoiCampaign(goiRow({ utms: { utm_campaign: "  promo-x  " } }))).toBe("promo-x");
  });

  it("resolves to empty string when utm_campaign is absent or invalid", () => {
    expect(resolveGoiCampaign(goiRow())).toBe("");
    expect(resolveGoiCampaign(goiRow({ utms: { utm_source: "meta" } }))).toBe("");
    expect(resolveGoiCampaign(goiRow({ utms: { utm_campaign: 42 as unknown as string } }))).toBe("");
  });

  it("truncates campaigns longer than 120 chars", () => {
    const long = "c".repeat(200);
    const out = resolveGoiCampaign(goiRow({ utms: { utm_campaign: long } }));
    expect(out).toHaveLength(120);
    expect(out).toBe("c".repeat(120));
  });

  it("(a) declara la cabecera viva exacta + UTM_CAMPAIGN como última columna", () => {
    expect(GOI_SHEET_HEADER).toEqual(CANONICAL_HEADER);
    expect(GOI_SHEET_HEADER).toHaveLength(30);
    expect(GOI_SHEET_HEADER.at(-1)).toBe("UTM_CAMPAIGN");
    // No se renombra ni reordena nada vivo y el 4º INTENTO se conserva.
    expect(GOI_SHEET_HEADER.slice(0, LIVE_IMPLANTES_HEADER.length)).toEqual(
      LIVE_IMPLANTES_HEADER,
    );
    expect(GOI_SHEET_HEADER).toContain("INTENTO DE CONTACTO #4");
  });

  it("resuelve ID/UTM_* por nombre en sus índices canónicos (AA..AD)", () => {
    // 1-based 27..30 = AA, AB, AC, AD.
    expect(ID_IDX).toBe(26);
    expect(SOURCE_IDX).toBe(27);
    expect(MEDIUM_IDX).toBe(28);
    expect(CAMPAIGN_IDX).toBe(29);
  });

  it("(b) serializa ID + UTMs en las columnas canónicas y el resto vacío", () => {
    const fecha = "2026-10-15T00:00:00.000Z";
    const values = leadRowToAppendValues(
      goiRow({
        utms: { utm_source: "meta", utm_medium: "cpc", utm_campaign: "jornada-imp" },
      }),
      fecha,
    );
    expect(values).toHaveLength(GOI_SHEET_HEADER.length);
    expect(values[ID_IDX]).toMatch(/^goi-[0-9a-f]{16}$/);
    expect(values[SOURCE_IDX]).toBe("meta");
    expect(values[MEDIUM_IDX]).toBe("cpc");
    expect(values[CAMPAIGN_IDX]).toBe("jornada-imp");
    // Columnas de la clínica intactas salvo ENLACE WHATSAPP, que escribe la app.
    const clinicCols = Array(21).fill("");
    clinicCols[4] = WHATSAPP_LINK_FORMULA;
    expect(values.slice(5, 26)).toEqual(clinicCols);
    // Contacto + horario en su sitio.
    expect(values.slice(0, 5)).toEqual([fecha, "manana", "Ana Ruiz", "+34612345678", "ana@example.com"]);
  });

  it("(c) un lead sin UTMs produce fila de ancho completo con atribución vacía", () => {
    const fecha = "2026-10-15T00:00:00.000Z";
    const values = leadRowToAppendValues(goiRow({ utms: {} }), fecha);
    expect(values).toHaveLength(30);
    expect(values.slice(SOURCE_IDX)).toEqual(["", "", ""]);
    // El ID nunca queda vacío, aunque no haya atribución.
    expect(values[ID_IDX]).not.toBe("");
  });

  it("(d) utm_campaign ausente/inválida deja la celda de campaña vacía (contrato intacto)", () => {
    for (const utms of [
      {},
      { utm_source: "meta" },
      { utm_campaign: "" },
      { utm_campaign: "   " },
      { utm_campaign: 123 as unknown as string },
    ]) {
      const values = leadRowToAppendValues(goiRow({ utms }));
      expect(values[CAMPAIGN_IDX]).toBe("");
      expect(values).toHaveLength(30);
    }
  });

  it("(d) la validación nunca bloquea un lead GOI por utm_campaign", () => {
    for (const utms of [{}, { utm_campaign: "promo" }, { utm_campaign: "x".repeat(500) }]) {
      const res = validateLead({
        clinic: "goi",
        nombre: "Ana Ruiz",
        telefono: "612345678",
        email: "ana@example.com",
        horario: "manana",
        consent: true,
        utms,
      });
      expect(res.ok).toBe(true);
    }
  });
});

describe("GOI ID determinista", () => {
  it("deriva un ID estable y determinista desde la fila (sin aleatorio)", () => {
    const a = resolveGoiLeadId(goiRow());
    const b = resolveGoiLeadId(goiRow());
    expect(a).toBe(b);
    expect(a).toMatch(/^goi-[0-9a-f]{16}$/);
    // No depende de la fecha: mismo contenido ⇒ mismo ID.
    expect(leadRowToAppendValues(goiRow(), "2026-10-15T00:00:00.000Z")[ID_IDX]).toBe(
      leadRowToAppendValues(goiRow(), "2030-01-01T00:00:00.000Z")[ID_IDX],
    );
  });

  it("da IDs distintos a contactos distintos", () => {
    expect(resolveGoiLeadId(goiRow())).not.toBe(
      resolveGoiLeadId(goiRow({ telefono: "+34600000000" })),
    );
    expect(resolveGoiLeadId(goiRow())).not.toBe(
      resolveGoiLeadId(goiRow({ email: "otra@example.com" })),
    );
  });

  it("respeta un lead_id explícito (mecanismo existente del repo)", () => {
    expect(resolveGoiLeadId(goiRow({ lead_id: "lead-42" }))).toBe("lead-42");
    expect(resolveGoiLeadId(goiRow({ lead_id: "  lead-7  " }))).toBe("lead-7");
  });

  it("es opaco: no filtra PII en texto claro", () => {
    const id = resolveGoiLeadId(goiRow());
    expect(id).not.toContain("ana@example.com");
    expect(id).not.toContain("Ana");
    expect(id).not.toContain("612345678");
  });
});
