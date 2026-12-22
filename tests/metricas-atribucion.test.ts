import { describe, expect, it } from "vitest";
import { atribuirLead, atribuirLeads, normalizarNombreCampana } from "../metricas/atribucion.mjs";

/**
 * Campañas y leads SINTÉTICOS para probar los tres niveles de atribución.
 */
const campanas = [
  { id: "111", nombre: "KP | IMPLANTES | DIC2026", gasto: 100 },
  { id: "222", nombre: "KP | ORTODONCIA | DIC2026", gasto: 80 },
  { id: "333", nombre: "KP | ESTÉTICA | DIC2026", gasto: 30 },
];

const diario = {
  "2026-12-10": { "111": 20, "222": 5, "333": 30 },
  "2026-12-11": { "111": 0, "222": 40, "333": 1 },
};

const contexto = { campanas, diario };

describe("metricas/atribucion · normalización de nombres", () => {
  it("normaliza NFKD, espacios colapsados y mayúsculas", () => {
    expect(normalizarNombreCampana("  kp |  estética  |  dic2026 ")).toBe("KP | ESTETICA | DIC2026");
  });
});

describe("metricas/atribucion · los tres niveles", () => {
  it("nivel 1: UTM_CAMPAIGN (id de Meta) manda aunque haya CAMPAÑA", () => {
    const r = atribuirLead(
      { utmCampaign: "111", campana: "KP | ORTODONCIA | DIC2026", fecha: "2026-12-11" },
      contexto,
    );
    expect(r).toEqual({
      campanaId: "111",
      nombre: "KP | IMPLANTES | DIC2026",
      metodo: "utm_campaign",
    });
  });

  it("nivel 2: sin UTM_CAMPAIGN, casa CAMPAÑA normalizada contra el nombre de Meta", () => {
    const r = atribuirLead(
      { utmCampaign: null, campana: "  kp |  ortodoncia | dic2026 ", fecha: "2026-12-10" },
      contexto,
    );
    expect(r).toEqual({
      campanaId: "222",
      nombre: "KP | ORTODONCIA | DIC2026",
      metodo: "campana",
    });
  });

  it("nivel 2 con CAMPAÑA que no existe en Meta: la conserva como nombre", () => {
    const r = atribuirLead(
      { utmCampaign: null, campana: "Jornada 1", fecha: "2026-12-10" },
      contexto,
    );
    expect(r).toEqual({ campanaId: null, nombre: "JORNADA 1", metodo: "campana" });
  });

  it("nivel 3: sin UTM ni CAMPAÑA, gana la campaña con más gasto del día del lead", () => {
    expect(atribuirLead({ utmCampaign: null, campana: null, fecha: "2026-12-10" }, contexto)).toEqual({
      campanaId: "333",
      nombre: "KP | ESTÉTICA | DIC2026",
      metodo: "fecha",
    });
    expect(atribuirLead({ utmCampaign: null, campana: null, fecha: "2026-12-11" }, contexto)).toEqual({
      campanaId: "222",
      nombre: "KP | ORTODONCIA | DIC2026",
      metodo: "fecha",
    });
  });

  it("sin datos suficientes devuelve null explícito y método sin_atribucion", () => {
    expect(atribuirLead({ utmCampaign: null, campana: null, fecha: "2026-09-09" }, contexto)).toEqual({
      campanaId: null,
      nombre: null,
      metodo: "sin_atribucion",
    });
    expect(atribuirLead({ utmCampaign: null, campana: null, fecha: null }, contexto)).toEqual({
      campanaId: null,
      nombre: null,
      metodo: "sin_atribucion",
    });
  });

  it("asigna lote completo adjuntando atribucion a cada lead", () => {
    const leads = [
      { nombre: "A", utmCampaign: "111", campana: null, fecha: "2026-12-10" },
      { nombre: "B", utmCampaign: null, campana: null, fecha: "2026-12-10" },
      { nombre: "C", utmCampaign: null, campana: null, fecha: "2026-09-09" },
    ];
    const atribuidos = atribuirLeads(leads, contexto);
    expect(atribuidos.map((l: { atribucion: { metodo: string } }) => l.atribucion.metodo)).toEqual([
      "utm_campaign",
      "fecha",
      "sin_atribucion",
    ]);
    expect(atribuidos[1].atribucion.campanaId).toBe("333");
  });
});
