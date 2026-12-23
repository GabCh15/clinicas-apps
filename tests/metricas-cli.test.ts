import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CLINICAS, obtenerClinica } from "../metricas/clinicas.mjs";
import { ejecutarCli } from "../metricas/cli.mjs";

const temporales: string[] = [];

afterEach(async () => {
  while (temporales.length) {
    const dir = temporales.pop() as string;
    await rm(dir, { recursive: true, force: true });
  }
});

describe("metricas/clinicas · registro de las 7 clínicas", () => {
  it("declara las 7 clínicas con hoja, cuentas Meta, pestañas y destino", () => {
    expect(CLINICAS).toHaveLength(7);
    const porKey = Object.fromEntries(CLINICAS.map((c: { key: string }) => [c.key, c]));
    expect(Object.keys(porKey).sort()).toEqual([
      "barbara-lizaur",
      "doctor-touron",
      "fades",
      "goi",
      "kp",
      "lahera-dental",
      "trinidad-fonolla",
    ]);

    expect(porKey.goi.sheetId).toBe("13UH-myAJHopT89n3OiAMpcLqub9jFEOmvrCvoqciB5Q");
    expect(porKey.goi.cuentasMeta).toEqual(["act_895761574683975"]);
    expect(porKey.goi.tabsLeads).toEqual(["LEADS"]);
    expect(porKey.goi.tabMetricas).toBe("MÉTRICAS");
    expect(porKey.goi.soloLectura).toBe(true);
    expect(porKey.kp.soloLectura).toBeFalsy();

    expect(porKey.kp.sheetId).toBe("1rx9kyOhd6Rv8gg_BVhO3S5zvN95HYpCjwMK6C3nOE4U");
    expect(porKey.kp.cuentasMeta).toEqual(["act_1731633664661123"]);
    expect(porKey.kp.tabMetricas).toBe("MÉTRICAS");
    expect(porKey.kp.desde).toBe("2026-11-08");

    expect(porKey["lahera-dental"].nombre).toBe("Lahera Dental");
    expect(porKey["lahera-dental"].sheetId).toBe("1uVF-k7fEGRcvWmUTMK9o6HusdmPIPn61Sntg7wEop-o");
    expect(porKey["lahera-dental"].cuentasMeta).toEqual(["act_1666583078313270"]);
    expect(porKey["lahera-dental"].tabsLeads).toEqual(["LEADS"]);
    expect(porKey["lahera-dental"].tabMetricas).toBe("MÉTRICAS");
    expect(porKey["lahera-dental"].soloLectura).toBe(false);
    expect(porKey["lahera-dental"].desde).toBeUndefined();

    for (const key of [
      "goi",
      "doctor-touron",
      "fades",
      "trinidad-fonolla",
      "barbara-lizaur",
      "lahera-dental",
    ]) {
      expect(porKey[key].desde).toBeUndefined();
    }

    expect(porKey["doctor-touron"].tabMetricas).toBe("MÉTRICAS 2026");
    expect(porKey["trinidad-fonolla"].tabMetricas).toBe("MÉTRICAS 2026");
    expect(porKey["barbara-lizaur"].tabMetricas).toBe("MÉTRICAS 2026");

    expect(porKey.fades.sheetId).toBe("1Esnd6HXGhjEfDfidVPio8-Or2Oe-wi62cvldmKyJThk");
    expect(porKey.fades.cuentasMeta).toEqual(["act_874454464986719", "act_873460332218228"]);
    expect(porKey.fades.tabsLeads).toEqual(["LEADS_IMPLANTES", "LEADS SD KIDS", "LEADS_CLASE GRATIS"]);
    expect(porKey.fades.tabsLeads).not.toContain("LEADS_PRUEBA");
    expect(porKey.fades.tabMetricas).toBe("MÉTRICAS 2026");
    expect(porKey.fades.columnas.fecha[0]).toBe("FECHA ENTRADA");
    expect(() => obtenerClinica("no-existe")).toThrow();
  });
});

describe("metricas/cli · dry-run con datos inyectados", () => {
  const leads = [
    {
      fecha: "2026-12-10",
      nombre: "Persona Sintética",
      telefono: "600000009",
      utmCampaign: "c1",
      campana: null,
      agendado: "Sí",
      acudio: "Sí",
      presupuesto: 1200,
      aceptado: 1200,
      facturado: 1200,
    },
  ];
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
        gasto: 60,
        clics: 120,
        mensajes: 4,
        visitasPerfil: null,
        gastoDiario: { "2026-12-10": 60 },
      },
    ],
    diario: { "2026-12-10": { c1: 60 } },
  };

  it("guarda el JSON de la clínica sin tocar la red ni Sheets", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "metricas-test-"));
    temporales.push(dir);
    const out = path.join(dir, "metricas-kp.json");
    let llamadasLeads = 0;
    let llamadasMeta = 0;

    const resultado = await ejecutarCli(["--clinica", "kp", "--dry-run", "--out", out], {
      leerLeads: async () => {
        llamadasLeads += 1;
        return leads;
      },
      leerMeta: async () => {
        llamadasMeta += 1;
        return meta;
      },
      leerCacheContactados: async () => new Map(),
    });

    expect(resultado.exitCode).toBe(0);
    expect(llamadasLeads).toBe(1);
    expect(llamadasMeta).toBe(1);
    const json = JSON.parse(await readFile(out, "utf8"));
    expect(json.clinica).toBe("kp");
    expect(json.hojaDestino).toBe("MÉTRICAS");
    expect(json.cabecera).toHaveLength(24);
    expect(json.dryRun).toBe(true);
    expect(json.filas.slice(-5).map((f: unknown[]) => f[2])).toEqual([
      "TOTAL",
      "Coste",
      "% conversión",
      "Diagnóstico",
      "Nota de atribución",
    ]);
  });

  it("sin --dry-run publica usando el publicador inyectado", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "metricas-test-"));
    temporales.push(dir);
    const out = path.join(dir, "metricas-kp.json");
    let publicado = null;
    const resultado = await ejecutarCli(["--clinica", "kp", "--out", out], {
      leerLeads: async () => leads,
      leerMeta: async () => meta,
      leerCacheContactados: async () => new Map(),
      guardarCacheContactados: async () => ({ written: false }),
      publicarMetricas: async (args) => {
        publicado = args;
        return { written: true };
      },
    });
    expect(resultado.exitCode).toBe(0);
    expect(publicado.tab).toBe("MÉTRICAS");
    expect(publicado.tabla.filas.length).toBeGreaterThan(0);
  });
});

describe("metricas/cli · flag --tab-prueba (pestaña MÉTRICAS PRUEBA)", () => {
  const leads = [
    {
      fecha: "2026-12-10",
      nombre: "Persona Sintética",
      telefono: "600000009",
      utmCampaign: "c1",
      campana: null,
      agendado: "Sí",
      acudio: "Sí",
      presupuesto: 1200,
      aceptado: 1200,
      facturado: 1200,
    },
  ];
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
        gasto: 60,
        clics: 120,
        mensajes: 4,
        visitasPerfil: null,
        gastoDiario: { "2026-12-10": 60 },
      },
    ],
    diario: { "2026-12-10": { c1: 60 } },
  };

  it("--clinica kp --tab-prueba --dry-run apunta a MÉTRICAS PRUEBA sin publicar", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "metricas-test-"));
    temporales.push(dir);
    const out = path.join(dir, "metricas-kp-prueba-dry.json");
    let publicado = false;

    const resultado = await ejecutarCli(
      ["--clinica", "kp", "--tab-prueba", "--dry-run", "--out", out],
      {
        leerLeads: async () => leads,
        leerMeta: async () => meta,
        leerCacheContactados: async () => new Map(),
        publicarMetricas: async () => {
          publicado = true;
          return { written: true };
        },
      },
    );

    expect(resultado.exitCode).toBe(0);
    expect(publicado).toBe(false);
    const json = JSON.parse(await readFile(out, "utf8"));
    expect(json.dryRun).toBe(true);
    expect(json.hojaDestino).toBe("MÉTRICAS PRUEBA");
  });

  it("--todas --tab-prueba publica las clínicas en MÉTRICAS PRUEBA (sin GOI)", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "metricas-test-"));
    temporales.push(dir);
    const out = path.join(dir, "metricas-todas-prueba.json");
    const publicadas: Array<{ clinica: string; tab: string }> = [];

    const resultado = await ejecutarCli(
      ["--todas", "--tab-prueba", "--out", out],
      {
        leerLeads: async () => leads,
        leerMeta: async () => meta,
        leerCacheContactados: async () => new Map(),
        guardarCacheContactados: async () => ({ written: false }),
        publicarMetricas: async (args) => {
          publicadas.push({ clinica: args.sheetId, tab: args.tab });
          return { written: true };
        },
        imprimirAviso: () => {},
      },
    );

    expect(resultado.exitCode).toBe(0);
    expect(publicadas).toHaveLength(6);
    expect(publicadas.every((p) => p.tab === "MÉTRICAS PRUEBA")).toBe(true);
    expect(publicadas.some((p) => p.clinica === obtenerClinica("goi").sheetId)).toBe(false);
  });
});

describe("metricas/cli · GOI solo lectura (S6)", () => {
  const leads = [
    {
      fecha: "2026-12-10",
      nombre: "Persona Sintética",
      telefono: "600000009",
      utmCampaign: "c1",
      campana: null,
      agendado: "Sí",
      acudio: "Sí",
      presupuesto: 1200,
      aceptado: 1200,
      facturado: 1200,
    },
  ];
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
        gasto: 60,
        clics: 120,
        mensajes: 4,
        visitasPerfil: null,
        gastoDiario: { "2026-12-10": 60 },
      },
    ],
    diario: { "2026-12-10": { c1: 60 } },
  };

  it("--todas saltea goi: no lee ni publica y lo informa", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "metricas-test-"));
    temporales.push(dir);
    const out = path.join(dir, "metricas-todas.json");
    const leidas: string[] = [];
    const publicadas: string[] = [];
    const avisos: string[] = [];
    const clinicaGoi = obtenerClinica("goi");

    const resultado = await ejecutarCli(["--todas", "--out", out], {
      leerLeads: async (clinica) => {
        leidas.push(clinica.key);
        return leads;
      },
      leerMeta: async () => meta,
      leerCacheContactados: async () => new Map(),
      guardarCacheContactados: async () => ({ written: false }),
      publicarMetricas: async (args) => {
        publicadas.push(args.sheetId);
        return { written: true };
      },
      imprimirAviso: (texto: string) => avisos.push(texto),
    });

    expect(resultado.exitCode).toBe(0);
    expect(leidas).not.toContain("goi");
    expect(leidas).toContain("lahera-dental");
    expect(publicadas).not.toContain(clinicaGoi.sheetId);
    expect(publicadas).toContain(obtenerClinica("lahera-dental").sheetId);
    expect(publicadas).toHaveLength(6);
    expect(avisos).toContain("[goi] solo lectura: no se publica");
    expect(resultado.informes.some((i) => i.clinica === "goi")).toBe(false);
    expect(resultado.errores).toEqual([]);
    const json = JSON.parse(await readFile(out, "utf8"));
    expect(json.clinicas.goi).toBeUndefined();
    expect(json.omitidas).toContainEqual({
      clinica: "goi",
      motivo: "solo lectura: no se publica",
    });
  });

  it("--todas --dry-run también saltea goi sin leerlo", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "metricas-test-"));
    temporales.push(dir);
    const out = path.join(dir, "metricas-todas-dry.json");
    const leidas: string[] = [];
    const avisos: string[] = [];

    const resultado = await ejecutarCli(["--todas", "--dry-run", "--out", out], {
      leerLeads: async (clinica) => {
        leidas.push(clinica.key);
        return leads;
      },
      leerMeta: async () => meta,
      leerCacheContactados: async () => new Map(),
      imprimirAviso: (texto: string) => avisos.push(texto),
    });

    expect(resultado.exitCode).toBe(0);
    expect(leidas).not.toContain("goi");
    expect(avisos).toContain("[goi] solo lectura: no se publica");
  });

  it("--clinica goi sin --dry-run falla con GOI es solo lectura y no lee ni publica", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "metricas-test-"));
    temporales.push(dir);
    const out = path.join(dir, "metricas-goi.json");
    let llamadasLeads = 0;
    let llamadasMeta = 0;
    let publicado = false;

    const resultado = await ejecutarCli(["--clinica", "goi", "--out", out], {
      leerLeads: async () => {
        llamadasLeads += 1;
        return leads;
      },
      leerMeta: async () => {
        llamadasMeta += 1;
        return meta;
      },
      leerCacheContactados: async () => new Map(),
      guardarCacheContactados: async () => ({ written: false }),
      publicarMetricas: async () => {
        publicado = true;
        return { written: true };
      },
    });

    expect(resultado.exitCode).not.toBe(0);
    expect(resultado.errores).toContainEqual({
      clinica: "goi",
      codigo: "metrics-solo-lectura",
      mensaje: "GOI es solo lectura",
    });
    expect(llamadasLeads).toBe(0);
    expect(llamadasMeta).toBe(0);
    expect(publicado).toBe(false);
    const json = JSON.parse(await readFile(out, "utf8"));
    expect(json.errores).toContainEqual({
      clinica: "goi",
      codigo: "metrics-solo-lectura",
      mensaje: "GOI es solo lectura",
    });
  });

  it("--clinica goi --dry-run se saltea y lo informa sin fallar", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "metricas-test-"));
    temporales.push(dir);
    const out = path.join(dir, "metricas-goi-dry.json");
    let llamadasLeads = 0;
    const avisos: string[] = [];

    const resultado = await ejecutarCli(
      ["--clinica", "goi", "--dry-run", "--out", out],
      {
        leerLeads: async () => {
          llamadasLeads += 1;
          return leads;
        },
        leerMeta: async () => meta,
        leerCacheContactados: async () => new Map(),
        imprimirAviso: (texto: string) => avisos.push(texto),
      },
    );

    expect(resultado.exitCode).toBe(0);
    expect(llamadasLeads).toBe(0);
    expect(avisos).toContain("[goi] solo lectura: no se publica");
  });
});

describe("metricas/cli · regresión de atribución en el flujo completo", () => {
  const leads = [
    {
      fecha: "2026-12-10",
      nombre: "Persona Sintética Uno",
      telefono: "600000101",
      utmCampaign: "c1",
      campana: null,
      agendado: "Sí",
      acudio: "Sí",
      presupuesto: 0,
      aceptado: 0,
      facturado: 0,
    },
    {
      fecha: "2026-12-10",
      nombre: null,
      telefono: "600000102",
      utmCampaign: "c1",
      campana: null,
      agendado: "No",
      acudio: null,
      presupuesto: 0,
      aceptado: 0,
      facturado: 0,
    },
    {
      fecha: "2026-12-11",
      nombre: "Persona Sintética Dos",
      telefono: "600000103",
      utmCampaign: null,
      campana: "KP | ORTODONCIA | DIC2026",
      agendado: "Sí",
      acudio: null,
      presupuesto: 0,
      aceptado: 0,
      facturado: 0,
    },
    {
      fecha: "2026-09-09",
      nombre: "Persona Sintética Tres",
      telefono: "600000104",
      utmCampaign: null,
      campana: null,
      agendado: "No",
      acudio: null,
      presupuesto: 0,
      aceptado: 0,
      facturado: 0,
    },
  ];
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
        gastoDiario: { "2026-12-11": 50 },
      },
    ],
    diario: {
      "2026-12-10": { c1: 100 },
      "2026-12-11": { c2: 50 },
    },
  };

  it("reparte los leads por método y cuadra nota, diagnóstico y filas de campaña", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "metricas-test-"));
    temporales.push(dir);
    const out = path.join(dir, "metricas-kp.json");
    const resultado = await ejecutarCli(["--clinica", "kp", "--dry-run", "--out", out], {
      leerLeads: async () => leads,
      leerMeta: async () => meta,
      leerCacheContactados: async () => new Map(),
    });

    expect(resultado.exitCode).toBe(0);
    const json = JSON.parse(await readFile(out, "utf8"));
    expect(json.totales.leads).toBe(4);
    expect(json.atribucionPorMetodo).toEqual({
      utm_campaign: 2,
      campana: 1,
      fecha: 0,
      sin_atribucion: 1,
    });
    const suma = Object.values(json.atribucionPorMetodo).reduce(
      (total, cantidad) => total + cantidad,
      0,
    );
    expect(suma).toBe(4);
    expect(json.filaSinCampana[8]).toBe(1);
    expect(json.diagnostico).toContain("Leads sin campaña atribuible: 1");
    expect(json.notaAtribucion).toContain(
      "Leads atribuidos: 3 (UTM_CAMPAIGN 2, CAMPAÑA 1, por fecha 0, sin atribuir 1).",
    );
    const porNombre = Object.fromEntries(json.filasCampana.map((fila) => [fila[2], fila[8]]));
    expect(porNombre["KP | IMPLANTES | DIC2026"]).toBe(2);
    expect(porNombre["KP | ORTODONCIA | DIC2026"]).toBe(1);
    expect(json.filasCampana.some((fila) => /PERSONA/i.test(String(fila[2] ?? "")))).toBe(false);
  });
});

describe("metricas/cli · corte `desde` de KP", () => {
  it("filtra campañas y diario antes de atribuir: excluye viejas y no cae al diario viejo", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "metricas-test-"));
    temporales.push(dir);
    const out = path.join(dir, "metricas-kp-desde.json");
    const meta = {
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
        "2026-06-03": { vieja1: 40 },
        "2026-11-08": { nueva: 80 },
      },
    };
    const leads = [
      {
        fecha: "2026-11-08",
        nombre: "Persona Nueva",
        telefono: "600000401",
        utmCampaign: "nueva",
        campana: null,
        agendado: "Sí",
        acudio: "Sí",
        presupuesto: 0,
        aceptado: 0,
        facturado: 0,
      },
      {
        fecha: "2026-11-08",
        nombre: "Persona Vieja",
        telefono: "600000402",
        utmCampaign: "vieja1",
        campana: null,
        agendado: "Sí",
        acudio: "Sí",
        presupuesto: 999,
        aceptado: 999,
        facturado: 999,
      },
      {
        fecha: "2026-06-03",
        nombre: "Persona Sin UTM",
        telefono: "600000403",
        utmCampaign: null,
        campana: null,
        agendado: "No",
        acudio: null,
        presupuesto: 0,
        aceptado: 0,
        facturado: 0,
      },
    ];

    const resultado = await ejecutarCli(["--clinica", "kp", "--dry-run", "--out", out], {
      leerLeads: async () => leads,
      leerMeta: async () => meta,
      leerCacheContactados: async () => new Map(),
    });

    expect(resultado.exitCode).toBe(0);
    const json = JSON.parse(await readFile(out, "utf8"));
    expect(json.filasCampana.map((fila: unknown[]) => fila[2])).toEqual([
      "KP | MORATALAZ | ABO 25 | IMPLANTES",
    ]);
    expect(json.totales.gasto).toBe(80);
    expect(json.totales.leads).toBe(2);
    expect(json.totales.aceptado).toBe(0);
    expect(json.filaTotal[19]).toBe(80);
    expect(json.filaSinCampana[2]).toBe("SIN CAMPAÑA");
    expect(json.filaSinCampana[8]).toBe(1);
    expect(json.atribucionPorMetodo).toEqual({
      utm_campaign: 1,
      campana: 0,
      fecha: 0,
      sin_atribucion: 1,
    });
  });
});

describe("metricas/cli · degradación cuando el clasificador IA falla", () => {
  it("deja los dudosos sin contar, avisa y termina con exit 0", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "metricas-test-"));
    temporales.push(dir);
    const out = path.join(dir, "metricas-kp.json");
    const leads = [
      {
        id: "C1",
        fecha: "2026-12-10",
        nombre: "Persona Sintética Contactada",
        telefono: "600000201",
        utmCampaign: "c1",
        campana: null,
        agendado: "Sí",
        acudio: "No",
        presupuesto: 0,
        aceptado: 0,
        facturado: 0,
        intentos: ["Habla con la paciente y coge cita"],
        observaciones: null,
      },
      {
        id: "D1",
        fecha: "2026-12-10",
        nombre: "Persona Sintética Dudosa",
        telefono: "600000202",
        utmCampaign: "c1",
        campana: null,
        agendado: "No",
        acudio: null,
        presupuesto: 0,
        aceptado: 0,
        facturado: 0,
        intentos: ["Llamada realizada sin más detalle"],
        observaciones: null,
      },
    ];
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
          gasto: 60,
          clics: 120,
          mensajes: 4,
          visitasPerfil: null,
          gastoDiario: { "2026-12-10": 60 },
        },
      ],
      diario: { "2026-12-10": { c1: 60 } },
    };
    const avisos: string[] = [];
    let llamadasIA = 0;
    const resultado = await ejecutarCli(["--clinica", "kp", "--dry-run", "--out", out], {
      leerLeads: async () => leads,
      leerMeta: async () => meta,
      leerCacheContactados: async () => new Map(),
      clasificarIA: async () => {
        llamadasIA += 1;
        throw new Error('clasificador IA respondió 429: {"error":{"code":429}}');
      },
      imprimirAviso: (texto: string) => avisos.push(texto),
    });

    expect(resultado.exitCode).toBe(0);
    expect(resultado.errores).toEqual([]);
    expect(llamadasIA).toBe(1);
    expect(avisos).toEqual([
      "[kp] aviso: clasificador IA no disponible (429); dudosos sin contar",
    ]);
    const json = JSON.parse(await readFile(out, "utf8"));
    expect(json.avisos).toEqual([
      "[kp] aviso: clasificador IA no disponible (429); dudosos sin contar",
    ]);
    const total = json.filas.find((fila: unknown[]) => fila[2] === "TOTAL");
    expect(total?.[9]).toBe(1);
  });
});
