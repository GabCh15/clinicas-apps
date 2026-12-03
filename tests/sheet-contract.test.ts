import { describe, expect, it } from "vitest";
import {
  CLINIC_SHEETS,
  SHEET_BASE_ALIASES,
  SHEET_IDENTITY_MOTIVO,
  SHEET_IDENTITY_NINO,
  SHEET_INGESTA_BASE,
  SHEET_LANDING_FIELDS,
  SHEET_QUEUE_CORE,
  SHEET_QUEUE_WORKFLOW,
  clinicSheet,
  ingestaExtraFields,
  planIngestaMigration,
  planQueueMigration,
  requiredIngestaHeader,
  requiredQueueHeader,
} from "../functions/api/_lib/sheetContract";

/**
 * Live row 1 measured against the real spreadsheets on 2026-10-18 (service
 * account, read-only). These fixtures are the migration input: they pin the
 * drift of each clinic, so a future rename in a sheet shows up as a failing
 * plan instead of a silent misplacement.
 */
const FIXTURES = {
  goiImplantes: [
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
  ],
  goiNinos: [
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
  sanchezIngesta: [
    "FECHA ENTRADA",
    "NOMBRE",
    "MÓVIL",
    "EMAIL",
    "SLUG",
    "UTM_SOURCE",
    "UTM_MEDIUM",
    "UTM_CAMPAIGN",
    "UTM_CONTENT",
    "UTM_TERM",
    "CONSULTA",
    "DOCUMENTO",
  ],
  sanchezImplantes: [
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
  ],
  sanchezVueltaCole: [
    "\ufeffFECHA ENTRADA",
    "AÑOS ",
    "NOMBRE",
    "MÓVIL",
    "EMAIL",
    "INTENTO CONTACTO #1",
    "INTENTO CONTACTO #2",
    "INTENTO CONTACTO #3",
    "ENLACE WHATSAPP",
    "FECHA CITA",
    "¿AGENDADO?",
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
    "",
    "MOTIVO DE ACTUALIZACIÓN - ESTADO DEL CLIENTE",
    "años",
  ],
  doctorTouronImplantes: [
    "FECHA ENTRADA",
    "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
    "NOMBRE",
    "MÓVIL",
    "EMAIL",
    "INTENTO CONTACTO #1",
    "INTENTO CONTACTO #2",
    "INTENTO CONTACTO #3",
    "ENLACE WHATSAPP",
    "FECHA DE CITA",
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
  ],
  barbaraImplantes: [
    "FECHA ENTRADA",
    "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
    "NOMBRE",
    "MÓVIL",
    "EMAIL",
    "CONTACTO WHATSAPP",
    "INTENTO CONTACTO #1",
    "INTENTO CONTACTO #2",
    "INTENTO CONTACTO #3",
    "FECHA CITA",
    "ENVIO WHATSAPP",
    "¿ AGENDADO ?",
    "RECORDATORIO DE ASISTENCIA 24 H",
    "¿ ACUDIÓ ?",
    "¿ COMPRÓ ?",
    "ACTUACIÓN PENDIENTE",
    "OBSERVACIONES",
    "PRESUPUESTO (€)",
    "FACTURACIÓN (€)",
    "ESTADO",
    "OBSERVACIONES POST PRESUPUESTO",
    "ACTUALIZACIÓN SEMANAL",
    "",
    "MOTIVO DE ACTUALIZACIÓN - ESTADO DEL CLIENTE",
  ],
} as const;

describe("sheet contract · base canónica", () => {
  it("la base universal de la ingesta son 12 columnas (ID primero, CAMPAÑA última, sin CATEGORIA), sin duplicados", () => {
    expect(SHEET_INGESTA_BASE).toHaveLength(12);
    expect(new Set(SHEET_INGESTA_BASE).size).toBe(12);
    // `CAMPAÑA` se APPENDEA: las 11 primeras posiciones no se mueven.
    expect(SHEET_INGESTA_BASE[11]).toBe("CAMPAÑA");
    for (const name of SHEET_QUEUE_CORE) expect(SHEET_INGESTA_BASE).toContain(name);
  });

  it("los campos de landing NO están en la base: el niño sólo aparece donde hay una cola de niños", () => {
    expect(SHEET_INGESTA_BASE).not.toContain(SHEET_LANDING_FIELDS.nino);
    expect(SHEET_INGESTA_BASE).not.toContain(SHEET_LANDING_FIELDS.motivo);
    expect(ingestaExtraFields([{ identity: { motivo: true } }])).toEqual([SHEET_LANDING_FIELDS.motivo]);
    expect(ingestaExtraFields([{ identity: { nino: true } }])).toEqual([SHEET_LANDING_FIELDS.nino]);
    expect(ingestaExtraFields([{ identity: { motivo: true } }, { identity: { nino: true } }])).toEqual([
      SHEET_LANDING_FIELDS.motivo,
      SHEET_LANDING_FIELDS.nino,
    ]);
    expect(ingestaExtraFields([])).toEqual([]);
    expect(requiredIngestaHeader([SHEET_LANDING_FIELDS.motivo, SHEET_LANDING_FIELDS.nino])).toHaveLength(14);
  });

  it("el prefijo de cola es el núcleo (4) más los campos de identidad que la landing pida", () => {
    expect(requiredQueueHeader()).toEqual([...SHEET_QUEUE_CORE]);
    expect(requiredQueueHeader({ motivo: true })).toEqual([
      "FECHA ENTRADA",
      SHEET_IDENTITY_MOTIVO,
      "NOMBRE",
      "MÓVIL",
      "EMAIL",
    ]);
    expect(requiredQueueHeader({ nino: true })).toEqual([
      "FECHA ENTRADA",
      SHEET_IDENTITY_NINO,
      "NOMBRE",
      "MÓVIL",
      "EMAIL",
    ]);
    expect(requiredQueueHeader({ motivo: true, nino: true })).toEqual([
      "FECHA ENTRADA",
      SHEET_IDENTITY_MOTIVO,
      SHEET_IDENTITY_NINO,
      "NOMBRE",
      "MÓVIL",
      "EMAIL",
    ]);
  });

  it("la identidad de la cola vive en la ingesta; el bloque de trabajo es sólo de la cola", () => {
    const ingesta = requiredIngestaHeader([SHEET_LANDING_FIELDS.motivo, SHEET_LANDING_FIELDS.nino]);
    for (const name of [...SHEET_QUEUE_CORE, SHEET_IDENTITY_MOTIVO, SHEET_IDENTITY_NINO]) {
      expect(ingesta, `${name} debe existir en la ingesta`).toContain(name);
    }
    for (const name of SHEET_QUEUE_WORKFLOW) {
      expect(ingesta, `${name} no debe estar en la ingesta`).not.toContain(name);
    }
    const attributionOnly = SHEET_INGESTA_BASE.filter((name) => !SHEET_QUEUE_CORE.includes(name));
    expect(attributionOnly).toEqual([
      "ID",
      "SLUG",
      "UTM_SOURCE",
      "UTM_MEDIUM",
      "UTM_CAMPAIGN",
      "UTM_CONTENT",
      "UTM_TERM",
      "CAMPAÑA",
    ]);
  });

  it("cada alias apunta a un nombre real del contrato y su clave no es canónica", () => {
    const known = new Set<string>([
      ...SHEET_INGESTA_BASE,
      ...Object.values(SHEET_LANDING_FIELDS),
      ...SHEET_QUEUE_WORKFLOW,
    ]);
    for (const [from, to] of Object.entries(SHEET_BASE_ALIASES)) {
      expect(known.has(to), `alias ${from} -> ${to}`).toBe(true);
      expect(SHEET_INGESTA_BASE.includes(from), `${from} no debería estar en los alias`).toBe(false);
    }
  });

  it("idempotencia: planificar sobre el contrato ya canónico no pide nada", () => {
    expect(planIngestaMigration(SHEET_INGESTA_BASE).ok).toBe(true);
    expect(
      planIngestaMigration(requiredIngestaHeader([SHEET_LANDING_FIELDS.motivo, SHEET_LANDING_FIELDS.nino]), [
        { identity: { motivo: true, nino: true } },
      ]).ok,
    ).toBe(true);
    for (const identity of [{}, { motivo: true }, { nino: true }, { motivo: true, nino: true }]) {
      expect(planQueueMigration(requiredQueueHeader(identity), identity).ok, JSON.stringify(identity)).toBe(true);
    }
  });
});

describe("sheet contract · plan medido (2026-10-18)", () => {
  it("GOI implantes (cola con motivo): renombra FECHA y TELEFONO; el bloque de la clínica es suyo", () => {
    const plan = planQueueMigration(FIXTURES.goiImplantes, { motivo: true });
    expect(plan.renames).toEqual([
      { from: "FECHA", to: "FECHA ENTRADA" },
      { from: "TELEFONO", to: "MÓVIL" },
    ]);
    expect(plan.additions).toEqual([]);
    expect(plan.orderDrift).toEqual([]);
    expect(plan.extras).toContain("INTENTO DE CONTACTO #4");
    expect(plan.ok).toBe(false);
  });

  it("GOI niños (cola con motivo y niño): solo renombra FECHA", () => {
    const plan = planQueueMigration(FIXTURES.goiNinos, { motivo: true, nino: true });
    expect(plan.renames).toEqual([{ from: "FECHA", to: "FECHA ENTRADA" }]);
    expect(plan.additions).toEqual([]);
  });

  it("doctor-touron, barbara-lizaur y sanchez implantes ya cumplen su prefijo: el error estaba en el código", () => {
    for (const fixture of [FIXTURES.doctorTouronImplantes, FIXTURES.barbaraImplantes, FIXTURES.sanchezImplantes]) {
      const plan = planQueueMigration(fixture, { motivo: true });
      expect(plan.renames).toEqual([]);
      expect(plan.additions).toEqual([]);
      expect(plan.ok).toBe(true);
    }
  });

  it("sanchez vuelta al cole (cola sin motivo, con niño): el BOM y 'AÑOS ' se absorben", () => {
    const plan = planQueueMigration(FIXTURES.sanchezVueltaCole, { nino: true });
    expect(plan.renames).toEqual([{ from: "AÑOS", to: "NOMBRE Y EDAD DEL NIÑO" }]);
    expect(plan.additions).toEqual([]);
    expect(plan.ok).toBe(false);
  });

  it("sanchez LEADS (ingesta): falta el bloque de atribución y sobra el nombre viejo del motivo", () => {
    const plan = planIngestaMigration(FIXTURES.sanchezIngesta, [{ identity: { motivo: true, nino: true } }]);
    expect(plan.required).toEqual(requiredIngestaHeader([SHEET_LANDING_FIELDS.motivo, SHEET_LANDING_FIELDS.nino]));
    expect(plan.renames).toEqual([{ from: "CONSULTA", to: "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA" }]);
    expect(plan.additions).toEqual(["ID", "CAMPAÑA", "NOMBRE Y EDAD DEL NIÑO"]);
    expect(plan.extras).toEqual(["DOCUMENTO"]);
    expect(plan.ok).toBe(false);
  });

  it("una cola evaluada como ingesta reporta todo lo que falta: los roles no son intercambiables", () => {
    const plan = planIngestaMigration(FIXTURES.goiImplantes, [{ identity: { motivo: true, nino: true } }]);
    expect(plan.ok).toBe(false);
    expect(plan.additions).toEqual(
      expect.arrayContaining(["NOMBRE Y EDAD DEL NIÑO", "UTM_TERM"]),
    );
  });
});

describe("sheet contract · registro de clínicas", () => {
  it("cada clínica tiene planilla, al menos una cola, y los ids son únicos", () => {
    const ids = CLINIC_SHEETS.map((entry) => entry.sheetId);
    expect(new Set(ids).size).toBe(ids.length);
    for (const entry of CLINIC_SHEETS) {
      expect(entry.sheetId.length).toBeGreaterThan(20);
      expect(entry.queues.length).toBeGreaterThan(0);
    }
  });

  it("cada cola declara qué campos de identidad recibe y quedan dentro de la ingesta de su clínica", () => {
    for (const entry of CLINIC_SHEETS) {
      const ingesta = requiredIngestaHeader(ingestaExtraFields(entry.queues));
      for (const queue of entry.queues) {
        expect(queue.identity, `${entry.clinic}/${queue.tab}`).toBeDefined();
        for (const name of requiredQueueHeader(queue.identity)) {
          expect(ingesta, `${entry.clinic}/${queue.tab}`).toContain(name);
        }
      }
    }
  });

  it("toda clínica declara su ingesta como LEADS: la pestaña se materializa, no se improvisa", () => {
    for (const entry of CLINIC_SHEETS) {
      expect(entry.ingestaTab, entry.clinic).toBe("LEADS");
    }
  });

  it("trinidad-fonolla resuelve su ingesta por LEADS y no declara ninguna pestaña rota", () => {
    expect(clinicSheet("trinidad-fonolla")?.ingestaTab).toBe("LEADS");
    expect(clinicSheet("trinidad-fonolla")).not.toHaveProperty("brokenTab");
  });

  it("clinicSheet no inventa clínicas", () => {
    expect(clinicSheet("inexistente")).toBeUndefined();
  });
});
