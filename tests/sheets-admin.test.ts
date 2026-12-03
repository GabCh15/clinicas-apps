import { describe, expect, it } from "vitest";
import {
  SHEET_PALETTE,
  buildCreateTabRequest,
  buildFreezeHeaderRequests,
  clinicLandingFields,
  declaredTabs,
  hexToTabColor,
  newIngestaHeader,
  newQueueHeader,
  planClinicMaterialization,
  queueCategory,
} from "../functions/api/_lib/sheetAdmin";
import { CLINIC_SHEETS, SHEET_INGESTA_BASE, clinicSheet } from "../functions/api/_lib/sheetContract";

const realTitles: Record<string, string[]> = {
  goi: [
    "LEADS_IMPLANTES",
    "LEADS_VUELTA AL COLE",
    "LEADS NIÑOS",
    "RELLAMADAS",
    "MÉTRICAS",
    "Calc_Data",
  ],
  "sanchez-arranz": [
    "LEADS IMPLANTES",
    "LEADS_VUELTA AL COLE",
    "NO DESEADOS",
    "MÉTRICAS",
    "LEADS",
    "DATA - LEADS_EDAD_TEMPRANA",
    "LEADS_ESTETICA",
  ],
  "doctor-touron": ["LEADS_IMPLANTES", "LEADS_VUELTA COLE", "LEADS_BODAS", "LEADS_ESTETICA DENTAL", "MÉTRICAS"],
  fades: ["LEADS SD KIDS", "LEADS_IMPLANTES", "LEADS_VUELTA AL COLE", "LEADS_CLASE GRATIS", "MÉTRICAS"],
  "barbara-lizaur": ["LEADS_IMPLANTES", "Vuelta_Cole", "MÉTRICAS"],
  "trinidad-fonolla": [
    "LEADS_VUELTA AL COLE",
    "LECTURA MÉTRICAS META",
    "LEADS_OR_CP",
    "LEADS_GE_CP_LO NOTAS",
    "LEADS_GE_CP_ADULTOS M",
    "MÉTRICAS",
    "LEADS_JORNADA_1",
  ],
  dentalara: ["LEADS_RRHH_TCAE", "LEADS_RRHH_COMERCIAL", "MÉTRICAS", "LEADS_CAMPAÑA XX", "LEADS"],
};

describe("sheet materialization · builders", () => {
  it("traduce color hex al formato de la API y rechaza lo que no es #rrggbb", () => {
    expect(hexToTabColor("#00ff00")).toEqual({ red: 0, green: 1, blue: 0 });
    expect(hexToTabColor("ff4cc3").green).toBeCloseTo(0x4c / 255, 5);
    expect(() => hexToTabColor("verde")).toThrow();
    expect(() => hexToTabColor("#fff")).toThrow();
  });

  it("la categoría decide el color: estética por nombre, infantil por identidad, implantes por defecto", () => {
    expect(queueCategory("LEADS_VUELTA AL COLE", { nino: true })).toBe("infantil");
    expect(queueCategory("LEADS_ESTETICA", { motivo: true })).toBe("estetica");
    expect(queueCategory("LEADS_IMPLANTES", { motivo: true })).toBe("implantes");
    for (const [category, hex] of Object.entries(SHEET_PALETTE)) {
      expect(hexToTabColor(hex), category).toBeDefined();
    }
  });

  it("una pestaña nueva nace con prefijo canónico + bloque de trabajo recomendado, sin duplicados", () => {
    const header = newQueueHeader({ motivo: true, nino: true });
    expect(header.slice(0, 6)).toEqual([
      "FECHA ENTRADA",
      "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
      "NOMBRE Y EDAD DEL NIÑO",
      "NOMBRE",
      "MÓVIL",
      "EMAIL",
    ]);
    expect(new Set(header).size).toBe(header.length);
    expect(header).toContain("ESTADO");
  });

  it("la ingesta nueva es la base universal más los campos de landing declarados", () => {
    const sansKids = newIngestaHeader([{ tab: "LEADS_IMPLANTES", identity: { motivo: true } }]);
    expect(sansKids).toEqual([...SHEET_INGESTA_BASE, "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA"]);
    const conKids = newIngestaHeader([
      { tab: "LEADS_IMPLANTES", identity: { motivo: true } },
      { tab: "LEADS_VUELTA AL COLE", identity: { nino: true } },
    ]);
    expect(conKids).toHaveLength(SHEET_INGESTA_BASE.length + 2);
  });

  it("el request de creación crea la pestaña con su color y la fila 1 congelada", () => {
    const request = buildCreateTabRequest("LEADS_ESTETICA", "estetica") as {
      addSheet: { properties: { title: string; tabColor: { red: number }; gridProperties: { frozenRowCount: number } } };
    };
    expect(request.addSheet.properties.title).toBe("LEADS_ESTETICA");
    expect(request.addSheet.properties.gridProperties.frozenRowCount).toBe(1);
    expect(request.addSheet.properties.tabColor.red).toBeCloseTo(1, 5);
  });

  it("congelar la cabecera de una pestaña existente es un update de una sola propiedad", () => {
    const requests = buildFreezeHeaderRequests(42) as Array<{ updateSheetProperties: { properties: unknown; fields: string } }>;
    expect(requests).toHaveLength(1);
    expect(requests[0].updateSheetProperties.fields).toBe("gridProperties.frozenRowCount");
  });

  it("los campos de landing que declara una clínica salen de sus colas, no de una lista fija", () => {
    expect(clinicLandingFields(clinicSheet("goi")!)).toEqual([
      "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
      "NOMBRE Y EDAD DEL NIÑO",
    ]);
    expect(clinicLandingFields(clinicSheet("barbara-lizaur")!)).toEqual([
      "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
      "NOMBRE Y EDAD DEL NIÑO",
    ]);
  });
});

describe("sheet materialization · declaración", () => {
  it("cada clínica declara su ingesta primero y ninguna pestaña se repite", () => {
    for (const clinic of CLINIC_SHEETS) {
      const tabs = declaredTabs(clinic);
      expect(tabs[0].title, clinic.clinic).toBe("LEADS");
      expect(tabs[0].role).toBe("ingesta");
      expect(new Set(tabs.map((tab) => tab.title)).size).toBe(tabs.length);
    }
  });

  it("el plan de una cola existente valida el prefijo, no el bloque de trabajo de la clínica", () => {
    const sanchez = clinicSheet("sanchez-arranz")!;
    const plan = planClinicMaterialization(sanchez, realTitles[sanchez.clinic], {
      // sólo el prefijo es materia del contrato; el resto de la fila es de la clínica
      "LEADS IMPLANTES": ["FECHA ENTRADA", "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA", "NOMBRE", "MÓVIL", "EMAIL", "ESTADO"],
    });
    const implantes = plan.tabs.find((tab) => tab.title === "LEADS IMPLANTES")!;
    expect(implantes.state).toBe("presente");
    expect(implantes.additions).toEqual([]);
    expect(implantes.renames).toEqual([]);
  });

  it("reporta falta cuando la pestaña declarada no existe en la planilla", () => {
    const goi = clinicSheet("goi")!;
    const plan = planClinicMaterialization(goi, realTitles.goi, {});
    expect(plan.missing).toEqual(["LEADS"]);
    expect(plan.tabs.find((tab) => tab.title === "LEADS_IMPLANTES")!.state).toBe("presente");
  });

  it("trinidad: la ingesta es LEADS y ya no hay pestaña rota que declarar", () => {
    const trinidad = clinicSheet("trinidad-fonolla")!;
    const plan = planClinicMaterialization(trinidad, realTitles["trinidad-fonolla"], {});
    expect(plan.missing).toEqual(["LEADS"]);
    expect(trinidad.ingestaTab).toBe("LEADS");
    expect(plan.brokenTab).toBeUndefined();
  });

  it("absorbe el BOM y las mayúsculas del nombre de pestaña (la API es case-insensitive)", () => {
    const barbara = clinicSheet("barbara-lizaur")!;
    const plan = planClinicMaterialization(barbara, realTitles["barbara-lizaur"], {
      LEADS_IMPLANTES: ["\ufeffFECHA ENTRADA", "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA", "NOMBRE", "MÓVIL", "EMAIL"],
    });
    const implantes = plan.tabs.find((tab) => tab.title === "LEADS_IMPLANTES")!;
    expect(implantes.state).toBe("presente");
    expect(implantes.additions).toEqual([]);
  });
});
