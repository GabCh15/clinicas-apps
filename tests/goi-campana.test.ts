import { describe, expect, it } from "vitest";
import { collectUtms } from "../src/lib/lead";
import { validateLead } from "../functions/api/_lib/validate";
import {
  GOI_LEADS_HEADER,
  goiLeadsCells,
  resolveGoiCampaign,
  resolveGoiLeadId,
} from "../functions/api/adapters/goi";
import { toColLetters } from "../functions/api/adapters/sheets";
import type { LeadRow } from "../functions/api/adapters/base";

/**
 * La atribución de GOI vive en `LEADS` (34 columnas, A..AH): la campaña va en
 * `UTM_CAMPAIGN` (id crudo) y en `CAMPAÑA` (nombre legible), el servicio de la
 * landing en `ORIGEN` y todo lo demás por NOMBRE de columna.
 *
 * Las pestañas de campaña antiguas quedaron congeladas: su cabecera de 30
 * columnas ya no es el destino de nada y no se declara aquí.
 */
const ID_IDX = GOI_LEADS_HEADER.indexOf("ID");
const SOURCE_IDX = GOI_LEADS_HEADER.indexOf("UTM_SOURCE");
const MEDIUM_IDX = GOI_LEADS_HEADER.indexOf("UTM_MEDIUM");
const CAMPAIGN_IDX = GOI_LEADS_HEADER.indexOf("UTM_CAMPAIGN");

function goiRow(overrides: Partial<LeadRow> = {}): LeadRow {
  return {
    nombre: "Ana Ruiz",
    telefono: "+34612345678",
    email: "ana@example.com",
    horario: "manana",
    consent: true,
    clinic: "goi",
    slug: "implantes",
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

  it("(a) la cabecera de destino es la de LEADS: 34 columnas con ORIGEN y DETALLE", () => {
    expect(GOI_LEADS_HEADER).toHaveLength(34);
    expect(toColLetters(GOI_LEADS_HEADER.length)).toBe("AH");
    expect(GOI_LEADS_HEADER.slice(0, 7)).toEqual([
      "FECHA",
      "NOMBRE",
      "TELEFONO",
      "EMAIL",
      "ORIGEN",
      "CAMPAÑA",
      "DETALLE",
    ]);
    expect(GOI_LEADS_HEADER.slice(ID_IDX)).toEqual([
      "ID",
      "SLUG",
      "UTM_SOURCE",
      "UTM_MEDIUM",
      "UTM_CAMPAIGN",
      "UTM_CONTENT",
      "UTM_TERM",
    ]);
  });

  it("resuelve ID/UTM_* por nombre en sus índices canónicos (AB..AH)", () => {
    // 1-based: ID 28 = AB, SLUG 29 = AC, UTM_SOURCE 30 = AD, UTM_MEDIUM 31 = AE,
    // UTM_CAMPAIGN 32 = AF, UTM_CONTENT 33 = AG, UTM_TERM 34 = AH.
    expect([ID_IDX, SOURCE_IDX, MEDIUM_IDX, CAMPAIGN_IDX]).toEqual([27, 29, 30, 31]);
    expect([28, 29, 30, 31, 32, 33, 34].map(toColLetters)).toEqual([
      "AB", "AC", "AD", "AE", "AF", "AG", "AH",
    ]);
  });

  it("(b) serializa ORIGEN + ID + UTMs por nombre y no toca las columnas de la clínica", () => {
    const cells = goiLeadsCells(
      goiRow({
        utms: { utm_source: "meta", utm_medium: "cpc", utm_campaign: "jornada-imp" },
      }),
      "2026-10-15T00:00:00.000Z",
    );
    expect(cells["ID"]).toMatch(/^goi-[0-9a-f]{16}$/);
    expect(cells["UTM_SOURCE"]).toBe("meta");
    expect(cells["UTM_MEDIUM"]).toBe("cpc");
    expect(cells["UTM_CAMPAIGN"]).toBe("jornada-imp");
    // Sin nombre verificado, CAMPAÑA enseña el id crudo: nunca una celda vacía
    // que se lea como «sin campaña».
    expect(cells["CAMPAÑA"]).toBe("jornada-imp");
    expect(cells["ORIGEN"]).toBe("Implantes");
    expect(cells["DETALLE"]).toBe("Horario: Mañana");
    expect(cells["FECHA"]).toBe("15/10/2026 02:00");
    // Nada de columnas de la clínica en la fila.
    for (const name of ["MOTIVO DE CONSULTA", "ESTADO", "PRESUPUESTO (€)", "ANOTACIONES"]) {
      expect(cells[name]).toBeUndefined();
    }
  });

  it("(c) un lead sin UTMs deja la atribución vacía y el ID nunca vacío", () => {
    const cells = goiLeadsCells(goiRow({ utms: {} }), "2026-10-15T00:00:00.000Z");
    expect([cells["UTM_SOURCE"], cells["UTM_MEDIUM"], cells["UTM_CAMPAIGN"], cells["CAMPAÑA"]]).toEqual([
      "",
      "",
      "",
      "",
    ]);
    expect(cells["ID"]).not.toBe("");
  });

  it("(d) utm_campaign ausente/inválida deja las celdas de campaña vacías (contrato intacto)", () => {
    for (const utms of [
      {},
      { utm_source: "meta" },
      { utm_campaign: "" },
      { utm_campaign: "   " },
      { utm_campaign: 123 as unknown as string },
    ]) {
      const cells = goiLeadsCells(goiRow({ utms }));
      expect(cells["UTM_CAMPAIGN"]).toBe("");
      expect(cells["CAMPAÑA"]).toBe("");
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
    expect(goiLeadsCells(goiRow(), "2026-10-15T00:00:00.000Z")[ID_IDX]).toBe(
      goiLeadsCells(goiRow(), "2030-01-01T00:00:00.000Z")[ID_IDX],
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
