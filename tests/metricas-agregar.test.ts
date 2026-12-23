import { describe, expect, it } from "vitest";
import { obtenerClinica } from "../metricas/clinicas.mjs";
import { CABECERA_METRICAS, agregarMetricas } from "../metricas/agregar.mjs";
import { resolverContactados } from "../metricas/contactados.mjs";

/**
 * Fixtures SINTÉTICOS: clínica KP con dos campañas de Meta y un lead sin
 * atribución posible. Ningún dato real de pacientes.
 */
const clinica = obtenerClinica("kp");

const meta = {
  campanas: [
    {
      id: "c1",
      nombre: "KP | IMPLANTES | DIC2026",
      objetivo: "OUTCOME_LEADS",
      estado: "ACTIVE",
      activa: true,
      inicio: "2026-12-01",
      fin: null,
      gasto: 100,
      clics: 500,
      mensajes: 10,
      visitasPerfil: null,
      gastoDiario: { "2026-12-10": 100 },
    },
    {
      id: "c2",
      nombre: "KP | ORTODONCIA | DIC2026",
      objetivo: "OUTCOME_TRAFFIC",
      estado: "PAUSED",
      activa: false,
      inicio: "2026-11-10",
      fin: "2026-11-30",
      gasto: 50,
      clics: 100,
      mensajes: 0,
      visitasPerfil: null,
      gastoDiario: { "2026-11-15": 50 },
    },
    {
      id: "c3",
      nombre: "KP | SIN GASTO NI LEADS",
      objetivo: "OUTCOME_LEADS",
      estado: "PAUSED",
      activa: false,
      inicio: "2026-11-09",
      fin: null,
      gasto: 0,
      clics: 0,
      mensajes: 0,
      visitasPerfil: null,
      gastoDiario: {},
    },
  ],
  diario: {
    "2026-12-10": { c1: 100 },
    "2026-11-15": { c2: 50 },
  },
};

const leads = [
  {
    fecha: "2026-12-10",
    nombre: "Persona Uno",
    telefono: "600000001",
    utmCampaign: "c1",
    campana: null,
    agendado: "Sí",
    acudio: "Sí",
    presupuesto: 1000,
    aceptado: 1000,
    facturado: 1000,
  },
  {
    fecha: "2026-12-10",
    nombre: "Persona Dos",
    telefono: "600000002",
    utmCampaign: "c1",
    campana: null,
    agendado: "Sí",
    acudio: null,
    presupuesto: 0,
    aceptado: 0,
    facturado: 0,
  },
  {
    fecha: "2026-11-15",
    nombre: "Persona Tres",
    telefono: "600000003",
    utmCampaign: null,
    campana: "KP | ORTODONCIA | DIC2026",
    agendado: "Sí",
    acudio: "No, cancela",
    presupuesto: 500,
    aceptado: 0,
    facturado: 0,
  },
  {
    fecha: "2026-09-09",
    nombre: "Persona Cuatro",
    telefono: "600000004",
    utmCampaign: null,
    campana: null,
    agendado: "No",
    acudio: null,
    presupuesto: 0,
    aceptado: 0,
    facturado: 0,
  },
];

describe("metricas/agregar · tabla canónica de 24 columnas", () => {
  const informe = agregarMetricas({ clinica, leads, meta });

  it("expone la cabecera canónica de 24 columnas con A vacía", () => {
    expect(CABECERA_METRICAS).toHaveLength(24);
    expect(CABECERA_METRICAS[0]).toBe("");
    expect(CABECERA_METRICAS[1]).toBe("Tipo de campaña");
    expect(CABECERA_METRICAS[8]).toBe("Leads");
    expect(CABECERA_METRICAS[9]).toBe("Contactados");
    expect(CABECERA_METRICAS[20]).toBe("ROAS (ACEPTADO)");
    expect(CABECERA_METRICAS[21]).toBe("ROAS (FACTURADO)");
    expect(CABECERA_METRICAS[23]).toBe("Fecha de fin");
    expect(informe.cabecera).toEqual(CABECERA_METRICAS);
    for (const fila of informe.filas) expect(fila).toHaveLength(24);
  });

  it("arma una fila por campaña con gasto o leads atribuidos y omite las vacías", () => {
    expect(informe.filasCampana).toHaveLength(2);
    expect(informe.filasCampana.map((f: unknown[]) => f[2])).toEqual([
      "KP | IMPLANTES | DIC2026",
      "KP | ORTODONCIA | DIC2026",
    ]);
    const c1 = informe.filasCampana[0];
    expect(c1[1]).toBe("Clientes potenciales");
    expect(c1[4]).toBe("Activo");
    expect(c1[5]).toBe(10);
    expect(c1[6]).toBeNull();
    expect(c1[7]).toBe(500);
    expect(c1[8]).toBe(2); // Leads
    expect(c1[9]).toBeNull(); // Contactados: S4/T6 aún no construido
    expect(c1[10]).toBe(2); // Agendados
    expect(c1[11]).toBe(1); // Asistencias
    expect(c1[12]).toBe(1); // Pendientes de asistir
    expect(c1[13]).toBe(0); // Inasistencias
    expect(c1[14]).toBe(1); // Presupuestos entregados
    expect(c1[15]).toBe(1); // Presupuestos aceptados
    expect(c1[16]).toBe(1000);
    expect(c1[17]).toBe(1000);
    expect(c1[18]).toBe(1000);
    expect(c1[19]).toBe(100);
    expect(c1[20]).toBe(10);
    expect(c1[21]).toBe(10);
    expect(c1[22]).toBe("2026-12-01");
    expect(c1[23]).toBeNull();

    const c2 = informe.filasCampana[1];
    expect(c2[4]).toBe("Inactivo");
    expect(c2[8]).toBe(1);
    expect(c2[10]).toBe(1);
    expect(c2[13]).toBe(1);
    expect(c2[16]).toBe(500);
    expect(c2[19]).toBe(50);
    expect(c2[23]).toBe("2026-11-30");
  });

  it("agrega fila SIN CAMPAÑA sólo para leads sin atribución", () => {
    expect(informe.filaSinCampana).not.toBeNull();
    expect(informe.filaSinCampana[2]).toBe("SIN CAMPAÑA");
    expect(informe.filaSinCampana[8]).toBe(1);
    expect(informe.filaSinCampana[16]).toBe(0);
    expect(informe.filaSinCampana[19]).toBeNull();
  });

  it("suma la fila TOTAL con los importes y ROAS", () => {
    const total = informe.filaTotal;
    expect(total[2]).toBe("TOTAL");
    expect(total[5]).toBe(10);
    expect(total[7]).toBe(600);
    expect(total[8]).toBe(4);
    expect(total[9]).toBeNull();
    expect(total[10]).toBe(3);
    expect(total[11]).toBe(1);
    expect(total[12]).toBe(1);
    expect(total[13]).toBe(1);
    expect(total[14]).toBe(2);
    expect(total[15]).toBe(1);
    expect(total[16]).toBe(1500);
    expect(total[17]).toBe(1000);
    expect(total[18]).toBe(1000);
    expect(total[19]).toBe(150);
    expect(total[20]).toBe(6.67);
    expect(total[21]).toBe(6.67);
  });

  it("agrega las filas Coste, % conversión, Diagnóstico y Nota de atribución debajo del TOTAL", () => {
    const etiquetas = informe.filas.slice(-5).map((f: unknown[]) => f[2]);
    expect(etiquetas).toEqual(["TOTAL", "Coste", "% conversión", "Diagnóstico", "Nota de atribución"]);

    const coste = informe.filaCoste;
    expect(coste[8]).toBe(37.5); // 150 / 4 leads
    expect(coste[10]).toBe(50); // 150 / 3 agendados
    expect(coste[11]).toBe(150); // 150 / 1 asistencia
    expect(coste[14]).toBe(75); // 150 / 2 presupuestos entregados
    expect(coste[15]).toBe(150); // 150 / 1 presupuesto aceptado
    expect(coste[9]).toBeNull(); // contactados no determinado

    const conversion = informe.filaConversion;
    expect(conversion[8]).toBe(100);
    expect(conversion[10]).toBe(75); // agendados / leads
    expect(conversion[11]).toBe(33.3); // asistencias / agendados
    expect(conversion[13]).toBe(33.3); // inasistencias / agendados
    expect(conversion[14]).toBe(50); // presupuestos entregados / leads
    expect(conversion[15]).toBe(50); // aceptados / presupuestos entregados

    expect(informe.filaDiagnostico[2]).toBe("Diagnóstico");
    expect(informe.filaDiagnostico[3]).toContain("Leads: 4");
    expect(informe.filaNota[2]).toBe("Nota de atribución");
    expect(informe.filaNota[3]).toContain("UTM_CAMPAIGN");
    expect(informe.filaNota[3]).toContain("CAMPAÑA");
    expect(informe.filaNota[3]).toContain("por fecha");
    expect(informe.atribucionPorMetodo).toEqual({
      utm_campaign: 2,
      campana: 1,
      fecha: 0,
      sin_atribucion: 1,
    });
    const sumaMetodos = Object.values(informe.atribucionPorMetodo).reduce(
      (total, cantidad) => total + cantidad,
      0,
    );
    expect(sumaMetodos).toBe(leads.length);
    expect(informe.filaNota[3]).toContain(
      "Leads atribuidos: 3 (UTM_CAMPAIGN 2, CAMPAÑA 1, por fecha 0, sin atribuir 1).",
    );
    expect(informe.filaDiagnostico[3]).toContain("Leads sin campaña atribuible: 1");
  });

  it("cuenta como sin_atribucion una atribución sin campaña ni nombre aunque declare un método", () => {
    const atribuciones = [
      { campanaId: null, nombre: null, metodo: "utm_campaign" },
      { campanaId: "c1", nombre: "KP | IMPLANTES | DIC2026", metodo: "utm_campaign" },
    ];
    const conAtribucionesRaras = agregarMetricas({
      clinica,
      leads: leads.slice(0, 2),
      meta,
      atribuciones,
    });
    expect(conAtribucionesRaras.atribucionPorMetodo).toEqual({
      utm_campaign: 1,
      campana: 0,
      fecha: 0,
      sin_atribucion: 1,
    });
    expect(conAtribucionesRaras.filaSinCampana[8]).toBe(1);
    expect(conAtribucionesRaras.filaNota[3]).toContain("Leads atribuidos: 1 (UTM_CAMPAIGN 1, CAMPAÑA 0, por fecha 0, sin atribuir 1).");
    expect(conAtribucionesRaras.filaDiagnostico[3]).toContain("Leads sin campaña atribuible: 1");
  });

  it("cuenta Contactados en el TOTAL aunque los leads no traigan ID", async () => {
    const sinResultado = {
      agendado: null,
      compro: null,
      cita: null,
      presupuesto: 0,
      aceptado: 0,
      facturado: 0,
    };
    const leadsSinId = [
      {
        ...leads[0],
        ...sinResultado,
        id: null,
        intentos: ["Habla con la paciente y coge cita"],
        observaciones: null,
      },
      {
        ...leads[1],
        ...sinResultado,
        id: null,
        intentos: ["No contesta", "Buzón de voz"],
        observaciones: null,
      },
    ];
    const { resultados } = await resolverContactados(leadsSinId, {});
    const informe = agregarMetricas({
      clinica,
      leads: leadsSinId,
      meta,
      contactados: resultados,
    });
    expect(informe.filasCampana[0][9]).toBe(1);
    expect(informe.filaTotal[9]).toBe(1);
  });

  it("cuenta Contactados >= Agendados aunque el lead agendado no tenga texto de intento", async () => {
    const leadsAgendados = [
      {
        id: "A1",
        fecha: "2026-12-10",
        nombre: "Persona Agendada Sin Texto",
        telefono: "600000011",
        utmCampaign: "c1",
        agendado: "Sí",
        acudio: null,
        presupuesto: 0,
        aceptado: 0,
        facturado: 0,
        intentos: [],
        observaciones: null,
      },
      {
        id: "A2",
        fecha: "2026-12-10",
        nombre: "Persona Agendada Que No Contesta",
        telefono: "600000012",
        utmCampaign: "c1",
        agendado: "Sí",
        acudio: null,
        presupuesto: 0,
        aceptado: 0,
        facturado: 0,
        intentos: ["No contesta"],
        observaciones: null,
      },
    ];
    const { resultados } = await resolverContactados(leadsAgendados, {});
    const informe = agregarMetricas({
      clinica,
      leads: leadsAgendados,
      meta,
      contactados: resultados,
    });
    expect(informe.filaTotal[10]).toBe(2); // Agendados
    expect(informe.filaTotal[9]).toBe(2); // Contactados
    expect(informe.filaTotal[9]).toBeGreaterThanOrEqual(informe.filaTotal[10]);
  });

  it("usa los veredictos de S4 para contar Contactados por campaña y en el TOTAL", () => {
    const leadsConId = leads.map((lead, i) => ({ ...lead, id: `L${i + 1}` }));
    const veredictos = new Map([
      ["L1", "contactado"],
      ["L2", "no_contactado"],
      ["L3", "contactado"],
      ["L4", "dudoso"],
    ]);
    const conContactados = agregarMetricas({
      clinica,
      leads: leadsConId,
      meta,
      contactados: veredictos,
    });
    expect(conContactados.filasCampana[0][9]).toBe(1); // c1: L1 contactado, L2 no
    expect(conContactados.filasCampana[1][9]).toBe(1); // c2: L3 contactado
    expect(conContactados.filaSinCampana[9]).toBe(0); // L4 dudoso no cuenta
    expect(conContactados.filaTotal[9]).toBe(2);
    expect(conContactados.filaCoste[9]).toBe(75); // 150 / 2 contactados
  });
});

describe("metricas/agregar · corte `desde` por clínica", () => {
  const metaCorte = {
    campanas: [
      {
        id: "vieja1",
        nombre: "Clientes potenciales | CBO",
        objetivo: "OUTCOME_LEADS",
        estado: "PAUSED",
        activa: false,
        inicio: "2026-06-03",
        fin: "2026-06-30",
        gasto: 40,
        clics: 10,
        mensajes: 0,
        visitasPerfil: null,
        gastoDiario: { "2026-06-03": 40 },
      },
      {
        id: "vieja2",
        nombre: "FOLLOW ME | CBO",
        objetivo: "OUTCOME_ENGAGEMENT",
        estado: "PAUSED",
        activa: false,
        inicio: "2026-06-03",
        fin: "2026-06-30",
        gasto: 25,
        clics: 5,
        mensajes: 0,
        visitasPerfil: null,
        gastoDiario: { "2026-06-03": 25 },
      },
      {
        id: "nueva",
        nombre: "KP | MORATALAZ | ABO 25 | IMPLANTES",
        objetivo: "OUTCOME_LEADS",
        estado: "ACTIVE",
        activa: true,
        inicio: "2026-11-08",
        fin: null,
        gasto: 80,
        clics: 20,
        mensajes: 3,
        visitasPerfil: null,
        gastoDiario: { "2026-11-08": 80 },
      },
    ],
    diario: {
      "2026-06-03": { vieja1: 40, vieja2: 25 },
      "2026-11-08": { nueva: 80 },
    },
  };

  const leadsCorte = [
    {
      fecha: "2026-11-08",
      nombre: "Persona Nueva",
      telefono: "600000301",
      utmCampaign: "nueva",
      campana: null,
      agendado: "Sí",
      acudio: "Sí",
      presupuesto: 500,
      aceptado: 0,
      facturado: 0,
    },
    {
      fecha: "2026-11-08",
      nombre: "Persona Vieja",
      telefono: "600000302",
      utmCampaign: "vieja1",
      campana: null,
      agendado: "Sí",
      acudio: "Sí",
      presupuesto: 999,
      aceptado: 999,
      facturado: 999,
    },
  ];

  it("con desde en KP excluye campañas anteriores, su gasto y sus leads", () => {
    const informe = agregarMetricas({
      clinica: obtenerClinica("kp"),
      leads: leadsCorte,
      meta: metaCorte,
    });
    expect(informe.filasCampana).toHaveLength(1);
    expect(informe.filasCampana[0][2]).toBe("KP | MORATALAZ | ABO 25 | IMPLANTES");
    expect(informe.filasCampana[0][8]).toBe(1);
    expect(informe.totales.gasto).toBe(80);
    expect(informe.totales.leads).toBe(1);
    expect(informe.totales.aceptado).toBe(0);
    expect(informe.filaTotal[19]).toBe(80);
    expect(informe.filaTotal[8]).toBe(1);
    expect(informe.atribucionPorMetodo).toEqual({
      utm_campaign: 1,
      campana: 0,
      fecha: 0,
      sin_atribucion: 0,
    });
    expect(informe.filaSinCampana).toBeNull();
    expect(
      informe.filasCampana.some((f: unknown[]) => /CLIENTES|FOLLOW/i.test(String(f[2]))),
    ).toBe(false);
  });

  it("sin desde (otras clínicas) incluye todas las campañas y sus leads", () => {
    const informe = agregarMetricas({
      clinica: obtenerClinica("doctor-touron"),
      leads: leadsCorte,
      meta: metaCorte,
    });
    expect(informe.filasCampana).toHaveLength(3);
    expect(informe.totales.gasto).toBe(145);
    expect(informe.totales.leads).toBe(2);
    expect(informe.atribucionPorMetodo.utm_campaign).toBe(2);
  });

  it("conserva campañas sin fecha de inicio aunque haya corte", () => {
    const metaSinInicio = {
      campanas: [
        {
          id: "sin-inicio",
          nombre: "CAMPAÑA SIN INICIO",
          objetivo: "OUTCOME_LEADS",
          estado: "ACTIVE",
          activa: true,
          inicio: null,
          fin: null,
          gasto: 15,
          clics: 1,
          mensajes: 0,
          visitasPerfil: null,
          gastoDiario: { "2026-11-08": 15 },
        },
        metaCorte.campanas[0],
      ],
      diario: {
        "2026-11-08": { "sin-inicio": 15 },
        "2026-06-03": { vieja1: 40 },
      },
    };
    const informe = agregarMetricas({
      clinica: obtenerClinica("kp"),
      leads: [],
      meta: metaSinInicio,
    });
    expect(informe.filasCampana).toHaveLength(1);
    expect(informe.filasCampana[0][2]).toBe("CAMPAÑA SIN INICIO");
    expect(informe.totales.gasto).toBe(15);
  });
});
