import { describe, expect, it } from "vitest";
import {
  GOI_SHEETS_COLUMNS,
  GOI_TAB_IMPLANTES,
  GOI_TAB_NINOS,
  GOI_TAB_VUELTA_COLE,
  goiKeyForLabel,
  goiLabelForKey,
  goiSheetColumns,
  type GoiSheetColumns,
} from "../functions/api/adapters/sheets-columns";

/**
 * Filas 1 VIVAS unificadas (leídas del Sheet GOI tras la unificación del
 * 2026-10-02): mismo concepto = misma etiqueta en las 3 hojas, sin claves
 * técnicas en cabecera. Solo NIÑOS trae UTM_CAMPAIGN (columna que las otras
 * hojas no tienen).
 */
const LIVE_HEADERS: Record<string, string[]> = {
  [GOI_TAB_IMPLANTES]: [
    "FECHA",
    "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
    "NOMBRE Y EDAD DEL NIÑO",
    "NOMBRE",
    "MÓVIL",
    "EMAIL",
    "INTENTO DE CONTACTO #1",
    "INTENTO DE CONTACTO #2",
    "INTENTO DE CONTACTO #3",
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
  ],
  [GOI_TAB_NINOS]: [
    "FECHA",
    "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
    "NOMBRE Y EDAD DEL NIÑO",
    "NOMBRE",
    "MÓVIL",
    "EMAIL",
    "INTENTO DE CONTACTO #1",
    "INTENTO DE CONTACTO #2",
    "INTENTO DE CONTACTO #3",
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
    "UTM_CAMPAIGN",
  ],
  [GOI_TAB_VUELTA_COLE]: [
    "FECHA",
    "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
    "NOMBRE Y EDAD DEL NIÑO",
    "NOMBRE",
    "MÓVIL",
    "EMAIL",
    "INTENTO DE CONTACTO #1",
    "INTENTO DE CONTACTO #2",
    "INTENTO DE CONTACTO #3",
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
  ],
};

const TABS = [GOI_TAB_IMPLANTES, GOI_TAB_NINOS, GOI_TAB_VUELTA_COLE];

function cols(tab: string): GoiSheetColumns {
  const c = goiSheetColumns(tab);
  expect(c, `falta config para ${tab}`).toBeDefined();
  return c!;
}

describe("sheets-columns GOI: etiqueta→clave por hoja", () => {
  it("registra las 3 hojas GOI con su backup", () => {
    for (const tab of TABS) {
      const c = cols(tab);
      expect(c.tab).toBe(tab);
      expect(c.backupTab).toBe(`${tab}_BACKUP_20261002`);
    }
  });

  it("etiquetas unificadas: mismo concepto = misma etiqueta en las 3", () => {
    const implantes = new Set(Object.keys(cols(GOI_TAB_IMPLANTES).labelToKey));
    const vuelta = new Set(Object.keys(cols(GOI_TAB_VUELTA_COLE).labelToKey));
    expect([...vuelta].sort()).toEqual([...implantes].sort());
    // Niños = base + UTM_CAMPAIGN (columna que solo existe allí).
    const ninos = new Set(Object.keys(cols(GOI_TAB_NINOS).labelToKey));
    expect([...ninos].filter((l) => !implantes.has(l)).sort()).toEqual(["UTM_CAMPAIGN"]);
    // Sin claves técnicas en ninguna cabecera (UTM_* son códigos, no SNAKE).
    const allowedUnderscore = new Set(["UTM_SOURCE", "UTM_MEDIUM", "UTM_CAMPAIGN"]);
    for (const label of implantes) {
      if (!allowedUnderscore.has(label)) {
        expect(label.includes("_")).toBe(false);
      }
    }
  });

  it("toda etiqueta viva resuelve a una clave", () => {
    for (const tab of TABS) {
      const c = cols(tab);
      const labels = LIVE_HEADERS[tab];
      expect(labels.length).toBeGreaterThan(0);
      for (const label of labels) {
        const key = c.labelToKey[label];
        expect(typeof key, `${tab}: sin clave para ${JSON.stringify(label)}`).toBe("string");
        expect(key.length).toBeGreaterThan(0);
      }
    }
  });

  it("sin duplicados: etiquetas únicas y claves únicas por hoja", () => {
    for (const tab of TABS) {
      const c = cols(tab);
      const labels = LIVE_HEADERS[tab];
      // Fixture sin etiquetas repetidas.
      expect(new Set(labels).size).toBe(labels.length);
      // El mapeo cubre exactamente esas etiquetas: ni faltan ni sobran.
      expect(new Set(Object.keys(c.labelToKey)).size).toBe(Object.keys(c.labelToKey).length);
      expect(Object.keys(c.labelToKey).sort()).toEqual([...new Set(labels)].sort());
      // Claves únicas (biyección: el reverso etiqueta←clave no ambigua).
      const keys = Object.values(c.labelToKey);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it("liveKeys sin duplicados y toda clave viva tiene etiqueta (sin técnicas)", () => {
    for (const tab of TABS) {
      const c = cols(tab);
      expect(new Set(c.liveKeys).size).toBe(c.liveKeys.length);
      expect(c.technicalKeys).toEqual([]);
      const mapped = new Set(Object.values(c.labelToKey));
      for (const key of c.liveKeys) {
        expect(mapped.has(key), `${tab}: clave viva sin etiqueta: ${key}`).toBe(true);
      }
    }
  });

  it("helpers: ida y vuelta + tab desconocido", () => {
    expect(goiKeyForLabel(GOI_TAB_IMPLANTES, "MÓVIL")).toBe("MOVIL");
    expect(goiKeyForLabel(GOI_TAB_NINOS, "NOMBRE Y EDAD DEL NIÑO")).toBe("NINO_NOMBRE_EDAD");
    expect(goiKeyForLabel(GOI_TAB_VUELTA_COLE, "FECHA CITA")).toBe("CITA_FECHA");
    expect(goiKeyForLabel(GOI_TAB_IMPLANTES, "INTENTO DE CONTACTO #1")).toBe("INTENTO_1");
    expect(goiKeyForLabel(GOI_TAB_NINOS, "RECORDATORIO DE ASISTENCIA 24H")).toBe("RECORDATORIO_24H");
    expect(goiKeyForLabel(GOI_TAB_VUELTA_COLE, "¿ACUDIÓ?")).toBe("ACUDIO");
    expect(goiKeyForLabel(GOI_TAB_IMPLANTES, "NO EXISTE")).toBeUndefined();
    // Vuelta completa etiqueta→clave→etiqueta.
    for (const tab of TABS) {
      const c = cols(tab);
      for (const [label, key] of Object.entries(c.labelToKey)) {
        expect(goiLabelForKey(tab, key)).toBe(label);
      }
    }
    expect(goiSheetColumns("LEADS_INEXISTENTE")).toBeUndefined();
    expect(goiKeyForLabel("LEADS_INEXISTENTE", "FECHA")).toBeUndefined();
    expect(goiLabelForKey("LEADS_INEXISTENTE", "FECHA")).toBe("FECHA");
  });

  it("GOI_SHEETS_COLUMNS expone exactamente las 3 hojas", () => {
    expect(new Set(Object.keys(GOI_SHEETS_COLUMNS)).size).toBe(3);
    for (const tab of TABS) {
      expect(GOI_SHEETS_COLUMNS[tab]).toBeDefined();
    }
  });
});
