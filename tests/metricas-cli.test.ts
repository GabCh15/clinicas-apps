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

describe("metricas/clinicas · registro de las 6 clínicas", () => {
  it("declara las 6 clínicas con hoja, cuentas Meta, pestañas y destino", () => {
    expect(CLINICAS).toHaveLength(6);
    const porKey = Object.fromEntries(CLINICAS.map((c: { key: string }) => [c.key, c]));
    expect(Object.keys(porKey).sort()).toEqual([
      "barbara-lizaur",
      "doctor-touron",
      "fades",
      "goi",
      "kp",
      "trinidad-fonolla",
    ]);

    expect(porKey.goi.sheetId).toBe("13UH-myAJHopT89n3OiAMpcLqub9jFEOmvrCvoqciB5Q");
    expect(porKey.goi.cuentasMeta).toEqual(["act_895761574683975"]);
    expect(porKey.goi.tabsLeads).toEqual(["LEADS"]);
    expect(porKey.goi.tabMetricas).toBe("MÉTRICAS");

    expect(porKey.kp.sheetId).toBe("1rx9kyOhd6Rv8gg_BVhO3S5zvN95HYpCjwMK6C3nOE4U");
    expect(porKey.kp.cuentasMeta).toEqual(["act_1731633664661123"]);
    expect(porKey.kp.tabMetricas).toBe("MÉTRICAS");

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
