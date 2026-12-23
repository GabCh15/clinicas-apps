import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { agregarMetricas, CABECERA_METRICAS } from "../metricas/agregar.mjs";
import { obtenerClinica } from "../metricas/clinicas.mjs";
import { ejecutarCli } from "../metricas/cli.mjs";
import {
  CABECERA_CACHE_CONTACTADOS,
  TAB_CACHE_CONTACTADOS,
  guardarCacheContactados,
  leerCacheContactados,
  leerPestania,
  publicarMetricas,
} from "../metricas/publicar.mjs";

const temporales: string[] = [];

afterEach(async () => {
  while (temporales.length) {
    const dir = temporales.pop() as string;
    await rm(dir, { recursive: true, force: true });
  }
});

async function tempDir() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "metricas-publicar-test-"));
  temporales.push(dir);
  return dir;
}

function parsearRango(rango) {
  const sep = rango.lastIndexOf("!");
  const tituloCrudo = sep >= 0 ? rango.slice(0, sep) : rango;
  const titulo = tituloCrudo.replace(/^'|'$/g, "").replace(/''/g, "'");
  return { titulo, celdas: sep >= 0 ? rango.slice(sep + 1) : "A:ZZ" };
}

function crearClienteFalso({ hojas, ...directas } = {}) {
  const librosSpec = hojas ?? directas;
  const libros = new Map();
  for (const [sheetId, tabs] of Object.entries(librosSpec)) {
    const mapa = new Map();
    for (const [title, values] of Object.entries(tabs)) {
      mapa.set(title, { sheetId: mapa.size + 100, title, values: clonarMatriz(values) });
    }
    libros.set(sheetId, mapa);
  }
  const log = { escrituras: [], limpiezas: [], batches: [], hojasAgregadas: [] };

  function libro(sheetId) {
    if (!libros.has(sheetId)) libros.set(sheetId, new Map());
    return libros.get(sheetId);
  }
  function tab(sheetId, titulo) {
    const encontrada = libro(sheetId).get(titulo);
    if (!encontrada) {
      const error = new Error(`tab inexistente: ${titulo}`);
      error.status = 404;
      throw error;
    }
    return encontrada;
  }

  const cliente = {
    async obtenerHojas(sheetId) {
      return [...libro(sheetId).values()].map((hoja) => ({
        sheetId: hoja.sheetId,
        title: hoja.title,
      }));
    },
    async leerValores(sheetId, rango) {
      const { titulo } = parsearRango(rango);
      return clonarMatriz(tab(sheetId, titulo).values);
    },
    async limpiar(sheetId, rango) {
      const { titulo } = parsearRango(rango);
      log.limpiezas.push({ sheetId, rango });
      tab(sheetId, titulo).values = [];
    },
    async escribir(sheetId, rango, values) {
      const { titulo } = parsearRango(rango);
      log.escrituras.push({ sheetId, rango, values: clonarMatriz(values) });
      tab(sheetId, titulo).values = clonarMatriz(values);
    },
    async loteEstructura(sheetId, requests) {
      log.batches.push({ sheetId, requests });
    },
    async agregarHoja(sheetId, titulo) {
      const mapa = libro(sheetId);
      if (mapa.has(titulo)) return tab(sheetId, titulo).sheetId;
      const nuevoId = 100 + mapa.size;
      mapa.set(titulo, { sheetId: nuevoId, title: titulo, values: [] });
      log.hojasAgregadas.push({ sheetId, titulo });
      return nuevoId;
    },
    _libros: libros,
    _log: log,
    _valores(sheetId, titulo) {
      return cloneVal(tab(sheetId, titulo).values);
    },
  };
  return cliente;
}

function cloneVal(valor) {
  if (Array.isArray(valor)) return valor.map(cloneVal);
  if (valor && typeof valor === "object") return { ...valor };
  return valor;
}
function clonarMatriz(values) {
  return cloneVal(Array.isArray(values) ? values : []);
}

const clinica = obtenerClinica("kp");
const leadsBase = [
  {
    id: "L1",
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
    intentos: ["Llamo y me cuenta que quiere operarse"],
    observaciones: null,
  },
  {
    id: "L2",
    fecha: "2026-12-10",
    nombre: "Persona Dos",
    telefono: "600000002",
    utmCampaign: "c1",
    campana: null,
    agendado: null,
    acudio: null,
    presupuesto: 0,
    aceptado: 0,
    facturado: 0,
    intentos: ["No contesta", "Buzón de voz"],
    observaciones: null,
  },
];
const metaBase = {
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
  ],
  diario: { "2026-12-10": { c1: 100 } },
};

function tablaDePrueba() {
  return agregarMetricas({ clinica, leads: leadsBase, meta: metaBase });
}

function filaTotalVacia(leads = 0) {
  const fila = new Array(24).fill("");
  fila[2] = "TOTAL";
  fila[8] = leads;
  return fila;
}

function hojaActualConTotal(leads) {
  return [
    CABECERA_METRICAS.map((c) => String(c)),
    ["", "", "Campaña Vieja", "", "", "", "", "", leads, "", "", "", "", "", "", "", "", "", "", "", "", "", "", ""],
    filaTotalVacia(leads).map((c) => String(c)),
  ];
}

function tablaConLeads(cantidad) {
  const leads = Array.from({ length: cantidad }, (_, indice) => ({
    id: `S${indice}`,
    fecha: "2026-12-10",
    nombre: `Persona Sintética ${indice}`,
    telefono: `6${String(indice).padStart(8, "0")}`,
    utmCampaign: "c1",
    campana: null,
    agendado: "No",
    acudio: null,
    presupuesto: 0,
    aceptado: 0,
    facturado: 0,
    intentos: ["No contesta"],
    observaciones: null,
  }));
  return agregarMetricas({ clinica, leads, meta: metaBase });
}

describe("metricas/publicar · lectura y snapshot", () => {
  it("leerPestania devuelve header y rows del tab", async () => {
    const cliente = crearClienteFalso({
      sheet1: { METRICAS: [["A", "B"], ["1", "2"], ["3", "4"]] },
    });
    const leida = await leerPestania("sheet1", "METRICAS", { cliente });
    expect(leida.header).toEqual(["A", "B"]);
    expect(leida.rows).toEqual([["1", "2"], ["3", "4"]]);
  });

  it("escribe el snapshot del contenido previo antes de publicar", async () => {
    const dir = await tempDir();
    const snapshotPath = path.join(dir, "snapshot.json");
    const previo = hojaActualConTotal(1);
    const cliente = crearClienteFalso({
      hoja1: { MÉTRICAS: previo },
    });

    const resultado = await publicarMetricas(
      {
        sheetId: "hoja1",
        tab: "MÉTRICAS",
        tabla: tablaDePrueba(),
        snapshotPath,
      },
      { cliente },
    );

    expect(resultado.written).toBe(true);
    const snapshot = JSON.parse(await readFile(snapshotPath, "utf8"));
    expect(snapshot.sheetId).toBe("hoja1");
    expect(snapshot.tab).toBe("MÉTRICAS");
    expect(snapshot.header).toEqual(previo[0]);
    expect(snapshot.rows).toEqual(previo.slice(1));
  });
});

describe("metricas/publicar · cuadres bloqueantes", () => {
  it("si la fila TOTAL no cuadra con campañas + SIN CAMPAÑA no escribe y devuelve error tipado", async () => {
    const dir = await tempDir();
    const cliente = crearClienteFalso({
      hoja1: { MÉTRICAS: [CABECERA_METRICAS.map((c) => String(c))] },
    });
    const tabla = tablaDePrueba();
    tabla.filas = tabla.filas.map((fila) => [...fila]);
    tabla.filas[tabla.filas.findIndex((f) => f[2] === "TOTAL")][8] += 1;

    let error = null;
    try {
      await publicarMetricas(
        {
          sheetId: "hoja1",
          tab: "MÉTRICAS",
          tabla,
          snapshotPath: path.join(dir, "snapshot.json"),
        },
        { cliente },
      );
    } catch (e) {
      error = e;
    }
    expect(error).toBeTruthy();
    expect(error.code).toBe("metrics-cuadre-total");
    expect(cliente._log.limpiezas).toHaveLength(0);
    expect(cliente._log.escrituras).toHaveLength(0);
    expect(cliente._log.batches).toHaveLength(0);
  });

  it("si Coste no coincide con Gasto / cantidad no escribe y devuelve error tipado", async () => {
    const dir = await tempDir();
    const cliente = crearClienteFalso({
      hoja1: { MÉTRICAS: [CABECERA_METRICAS.map((c) => String(c))] },
    });
    const tabla = tablaDePrueba();
    tabla.filas = tabla.filas.map((fila) => [...fila]);
    const coste = tabla.filas.find((f) => f[2] === "Coste");
    coste[8] = 999;

    let error = null;
    try {
      await publicarMetricas(
        {
          sheetId: "hoja1",
          tab: "MÉTRICAS",
          tabla,
          snapshotPath: path.join(dir, "snapshot.json"),
        },
        { cliente },
      );
    } catch (e) {
      error = e;
    }
    expect(error).toBeTruthy();
    expect(error.code).toBe("metrics-cuadre-coste");
    expect(cliente._log.limpiezas).toHaveLength(0);
    expect(cliente._log.escrituras).toHaveLength(0);
  });

  it("guardrail anti-pérdida: si el tab publicado tiene más leads que la corrida nueva, falla metrics-regression sin escribir", async () => {
    const dir = await tempDir();
    const cliente = crearClienteFalso({
      hoja1: { MÉTRICAS: hojaActualConTotal(10) },
    });

    let error = null;
    try {
      await publicarMetricas(
        {
          sheetId: "hoja1",
          tab: "MÉTRICAS",
          tabla: tablaDePrueba(), // 2 leads
          snapshotPath: path.join(dir, "snapshot.json"),
        },
        { cliente },
      );
    } catch (e) {
      error = e;
    }
    expect(error).toBeTruthy();
    expect(error.code).toBe("metrics-regression");
    expect(cliente._log.limpiezas).toHaveLength(0);
    expect(cliente._log.escrituras).toHaveLength(0);
    expect(cliente._valores("hoja1", "MÉTRICAS")).toEqual(hojaActualConTotal(10));
  });

  it("guardrail anti-pérdida: tolera una baja del 3,9 % (273 vs 284) y publica", async () => {
    const dir = await tempDir();
    const cliente = crearClienteFalso({
      hoja1: { MÉTRICAS: hojaActualConTotal(284) },
    });

    const resultado = await publicarMetricas(
      {
        sheetId: "hoja1",
        tab: "MÉTRICAS",
        tabla: tablaConLeads(273),
        snapshotPath: path.join(dir, "snapshot.json"),
      },
      { cliente },
    );

    expect(resultado.written).toBe(true);
    expect(cliente._log.escrituras).toHaveLength(1);
  });

  it("guardrail anti-pérdida: bloquea una baja mayor al 10 % (250 vs 284) con metrics-regression", async () => {
    const dir = await tempDir();
    const cliente = crearClienteFalso({
      hoja1: { MÉTRICAS: hojaActualConTotal(284) },
    });

    let error = null;
    try {
      await publicarMetricas(
        {
          sheetId: "hoja1",
          tab: "MÉTRICAS",
          tabla: tablaConLeads(250),
          snapshotPath: path.join(dir, "snapshot.json"),
        },
        { cliente },
      );
    } catch (e) {
      error = e;
    }
    expect(error).toBeTruthy();
    expect(error.code).toBe("metrics-regression");
    expect(cliente._log.limpiezas).toHaveLength(0);
    expect(cliente._log.escrituras).toHaveLength(0);
    expect(cliente._valores("hoja1", "MÉTRICAS")).toEqual(hojaActualConTotal(284));
  });

  it("guardrail anti-pérdida: bloquea 0 leads nuevos frente a 100 publicados", async () => {
    const dir = await tempDir();
    const cliente = crearClienteFalso({
      hoja1: { MÉTRICAS: hojaActualConTotal(100) },
    });

    let error = null;
    try {
      await publicarMetricas(
        {
          sheetId: "hoja1",
          tab: "MÉTRICAS",
          tabla: tablaConLeads(0),
          snapshotPath: path.join(dir, "snapshot.json"),
        },
        { cliente },
      );
    } catch (e) {
      error = e;
    }
    expect(error).toBeTruthy();
    expect(error.code).toBe("metrics-regression");
    expect(cliente._log.limpiezas).toHaveLength(0);
    expect(cliente._log.escrituras).toHaveLength(0);
  });

  it("guardrail anti-pérdida: un tab vacío no bloquea la primera publicación", async () => {
    const dir = await tempDir();
    const cliente = crearClienteFalso({
      hoja1: { MÉTRICAS: [] },
    });

    const resultado = await publicarMetricas(
      {
        sheetId: "hoja1",
        tab: "MÉTRICAS",
        tabla: tablaDePrueba(),
        snapshotPath: path.join(dir, "snapshot.json"),
      },
      { cliente },
    );

    expect(resultado.written).toBe(true);
    expect(cliente._log.escrituras).toHaveLength(1);
  });
});

describe("metricas/publicar · escritura, idempotencia y formato", () => {
  it("escribe la tabla canónica con A vacía, filas derivadas y formato vía batchUpdate", async () => {
    const dir = await tempDir();
    const cliente = crearClienteFalso({
      hoja1: { MÉTRICAS: [CABECERA_METRICAS.map((c) => String(c))] },
    });
    const tabla = tablaDePrueba();

    const resultado = await publicarMetricas(
      {
        sheetId: "hoja1",
        tab: "MÉTRICAS",
        tabla,
        snapshotPath: path.join(dir, "snapshot.json"),
      },
      { cliente },
    );

    expect(resultado.written).toBe(true);
    const escritas = cliente._valores("hoja1", "MÉTRICAS");
    expect(escritas).toHaveLength(1 + tabla.filas.length);
    expect(escritas[0]).toEqual(CABECERA_METRICAS.map((c) => String(c)));
    for (const fila of escritas) {
      expect(fila).toHaveLength(24);
      expect(fila[0]).toBe("");
    }
    const etiquetas = escritas.slice(1).map((f) => f[2]);
    expect(etiquetas).toEqual([
      "KP | IMPLANTES | DIC2026",
      "TOTAL",
      "Coste",
      "% conversión",
      "Diagnóstico",
      "Nota de atribución",
    ]);
    const totalFila = escritas.find((f) => f[2] === "TOTAL");
    expect(Number(totalFila[8])).toBe(2);
    const conversionFila = escritas.find((f) => f[2] === "% conversión");
    expect(Number(conversionFila[8])).toBe(1); // 100% guardado como fracción para formato 0.0%

    expect(cliente._log.limpiezas[0].rango).toContain("MÉTRICAS");
    expect(cliente._log.escrituras[0].rango).toContain("MÉTRICAS");
    expect(cliente._log.batches).toHaveLength(1);
    const { requests } = cliente._log.batches[0];

    const congelada = requests.find((r) => r.updateSheetProperties);
    expect(congelada.updateSheetProperties.properties.gridProperties).toEqual({
      frozenRowCount: 1,
    });
    expect(congelada.updateSheetProperties.fields).toBe("gridProperties.frozenRowCount");

    const header = requests.find(
      (r) =>
        r.repeatCell?.range.startRowIndex === 0 &&
        r.repeatCell?.range.endRowIndex === 1,
    );
    expect(header.repeatCell.cell.userEnteredFormat.backgroundColor).toEqual({
      red: 0.15,
      green: 0.27,
      blue: 0.35,
    });
    expect(header.repeatCell.cell.userEnteredFormat.textFormat.bold).toBe(true);
    expect(header.repeatCell.cell.userEnteredFormat.textFormat.foregroundColor).toEqual({
      red: 1,
      green: 1,
      blue: 1,
    });

    const totalFilaIdx = escritas.findIndex((f) => f[2] === "TOTAL");
    const total = requests.find(
      (r) =>
        r.repeatCell?.range.startRowIndex === totalFilaIdx &&
        r.repeatCell?.range.endRowIndex === totalFilaIdx + 1 &&
        r.repeatCell?.cell.userEnteredFormat?.backgroundColor,
    );
    expect(total.repeatCell.cell.userEnteredFormat.backgroundColor).toEqual({
      red: 0.93,
      green: 0.93,
      blue: 0.93,
    });
    expect(total.repeatCell.cell.userEnteredFormat.textFormat.bold).toBe(true);

    const formatos = requests
      .filter((r) => r.repeatCell?.cell.userEnteredFormat?.numberFormat)
      .map((r) => ({
        rango: r.repeatCell.range,
        patron: r.repeatCell.cell.userEnteredFormat.numberFormat.pattern,
      }));
    expect(formatos.some((f) => f.patron === "#,##0" && f.rango.startColumnIndex === 5)).toBe(true);
    expect(formatos.some((f) => f.patron === "#,##0.00 €" && f.rango.startColumnIndex === 16)).toBe(true);
    expect(formatos.some((f) => f.patron === "0.00" && f.rango.startColumnIndex === 20)).toBe(true);
    const conversionIdx = escritas.findIndex((f) => f[2] === "% conversión");
    expect(
      formatos.some(
        (f) =>
          f.patron === "0.0%" &&
          f.rango.startRowIndex === conversionIdx &&
          f.rango.endRowIndex === conversionIdx + 1,
      ),
    ).toBe(true);

    const noteIdx = escritas.findIndex((f) => f[2] === "Nota de atribución");
    const nota = requests.find(
      (r) =>
        r.repeatCell?.range.startRowIndex === noteIdx &&
        r.repeatCell?.cell.userEnteredFormat?.textFormat?.italic === true,
    );
    expect(nota).toBeTruthy();
  });

  it("es idempotente: si el tab ya coincide con la tabla no escribe ni aplica batchUpdate", async () => {
    const dir = await tempDir();
    const cliente = crearClienteFalso({
      hoja1: { MÉTRICAS: [CABECERA_METRICAS.map((c) => String(c))] },
    });
    const primera = await publicarMetricas(
      {
        sheetId: "hoja1",
        tab: "MÉTRICAS",
        tabla: tablaDePrueba(),
        snapshotPath: path.join(dir, "snapshot1.json"),
      },
      { cliente },
    );
    expect(primera.written).toBe(true);
    const escriturasAntes = cliente._log.escrituras.length;
    const batchesAntes = cliente._log.batches.length;
    const limpiezasAntes = cliente._log.limpiezas.length;

    const segunda = await publicarMetricas(
      {
        sheetId: "hoja1",
        tab: "MÉTRICAS",
        tabla: tablaDePrueba(),
        snapshotPath: path.join(dir, "snapshot2.json"),
      },
      { cliente },
    );
    expect(segunda.written).toBe(false);
    expect(cliente._log.escrituras.length).toBe(escriturasAntes);
    expect(cliente._log.batches.length).toBe(batchesAntes);
    expect(cliente._log.limpiezas.length).toBe(limpiezasAntes);
  });
});

describe("metricas/publicar · caché _CONTACTADOS", () => {
  it("lee mapa vacío si el tab _CONTACTADOS no existe", async () => {
    const cliente = crearClienteFalso({ hoja1: { MÉTRICAS: [] } });
    const cache = await leerCacheContactados("hoja1", { cliente });
    expect(cache).toBeInstanceOf(Map);
    expect(cache.size).toBe(0);
  });

  it("crea la pestaña si falta y hace upsert por ID sin pisar filas manuales", async () => {
    const cliente = crearClienteFalso({ hoja1: { MÉTRICAS: [] } });
    const resultado = await guardarCacheContactados(
      "hoja1",
      new Map([
        [
          "C1",
          {
            paciente: "Persona Uno",
            veredicto: "contactado",
            evidencia: "Habla con la paciente",
            metodo: "regla",
            textoHash: "hash-1",
            fecha: "2026-12-20",
          },
        ],
      ]),
      { cliente },
    );
    expect(resultado.written).toBe(true);
    expect(cliente._log.hojasAgregadas).toEqual([
      { sheetId: "hoja1", titulo: TAB_CACHE_CONTACTADOS },
    ]);
    const valores = cliente._valores("hoja1", TAB_CACHE_CONTACTADOS);
    expect(valores[0]).toEqual(CABECERA_CACHE_CONTACTADOS);
    expect(valores[1][0]).toBe("C1");
    expect(valores[1][2]).toBe("contactado");

    // Sembrar una fila manual existente que no debe pisarse.
    valores.push([
      "M1",
      "Paciente Manual",
      "no_contactado",
      "Override clínica",
      "manual",
      "hash-manual",
      "2026-12-19",
    ]);
    cliente._libros.get("hoja1").get(TAB_CACHE_CONTACTADOS).values = clonarMatriz(valores);

    await guardarCacheContactados(
      "hoja1",
      [
        {
          id: "C1",
          paciente: "Persona Uno",
          veredicto: "no_contactado",
          evidencia: "Cambió el texto",
          metodo: "ia",
          textoHash: "hash-2",
          fecha: "2026-12-21",
        },
        {
          id: "C2",
          paciente: "Persona Dos",
          veredicto: "contactado",
          evidencia: "Coge cita",
          metodo: "regla",
          textoHash: "hash-3",
          fecha: "2026-12-21",
        },
        {
          id: "M1",
          paciente: "Paciente Manual",
          veredicto: "contactado",
          evidencia: "Intento de IA",
          metodo: "ia",
          textoHash: "hash-malo",
          fecha: "2026-12-21",
        },
      ],
      { cliente },
    );

    const despues = cliente._valores("hoja1", TAB_CACHE_CONTACTADOS);
    const porId = new Map(despues.slice(1).map((fila) => [fila[0], fila]));
    expect(porId.get("C1")[2]).toBe("no_contactado");
    expect(porId.get("C1")[4]).toBe("ia");
    expect(porId.get("C1")[6]).toBe("2026-12-21");
    expect(porId.get("C2")[2]).toBe("contactado");
    expect(porId.get("M1")[2]).toBe("no_contactado");
    expect(porId.get("M1")[4]).toBe("manual");
    expect(despues.slice(1)).toHaveLength(3);

    const cache = await leerCacheContactados("hoja1", { cliente });
    expect(cache.get("C1")).toMatchObject({
      veredicto: "no_contactado",
      metodo: "ia",
      textoHash: "hash-2",
      fecha: "2026-12-21",
      evidencia: "Cambió el texto",
    });
    expect(cache.get("M1").metodo).toBe("manual");
  });
});

describe("metricas/publicar · CLI con cliente falso", () => {
  it("publica de verdad sin --dry-run, guarda cache nueva y escribe la tabla", async () => {
    const dir = await tempDir();
    const cliente = crearClienteFalso({
      [clinica.sheetId]: { [clinica.tabMetricas]: [CABECERA_METRICAS.map((c) => String(c))] },
    });
    const envPrevio = { ...process.env };
    delete process.env.LLM_API_KEY;
    delete process.env.LLM_BASE_URL;
    delete process.env.LLM_MODEL;

    try {
      const resultado = await ejecutarCli(
        ["--clinica", "kp", "--out", path.join(dir, "salida.json")],
        {
          leerLeads: async () => leadsBase,
          leerMeta: async () => metaBase,
          cliente,
          snapshotDir: path.join(dir, "snapshots"),
        },
      );
      expect(resultado.exitCode).toBe(0);
      const escritas = cliente._valores(clinica.sheetId, clinica.tabMetricas);
      expect(escritas[0]).toEqual(CABECERA_METRICAS.map((c) => String(c)));
      expect(escritas.some((f) => f[2] === "TOTAL")).toBe(true);
      const cache = await leerCacheContactados(clinica.sheetId, { cliente });
      expect(cache.get("L1")).toMatchObject({
        veredicto: "contactado",
        metodo: "regla",
      });
      expect(cache.get("L2")).toMatchObject({
        veredicto: "no_contactado",
        metodo: "regla",
      });
      const snapshot = JSON.parse(
        await readFile(path.join(dir, "snapshots", "snapshot-kp.json"), "utf8"),
      );
      expect(snapshot.tab).toBe(clinica.tabMetricas);
    } finally {
      process.env = envPrevio;
    }
  });

  it("--tab-prueba publica en MÉTRICAS PRUEBA sin tocar MÉTRICAS ni recrear la pestaña", async () => {
    const dir = await tempDir();
    const tabNormalPrevio = [CABECERA_METRICAS.map((c) => String(c))];
    const tabPruebaPrevio = [CABECERA_METRICAS.map((c) => String(c))];
    const cliente = crearClienteFalso({
      [clinica.sheetId]: {
        [clinica.tabMetricas]: tabNormalPrevio,
        "MÉTRICAS PRUEBA": tabPruebaPrevio,
      },
    });
    const envPrevio = { ...process.env };
    delete process.env.LLM_API_KEY;
    delete process.env.LLM_BASE_URL;
    delete process.env.LLM_MODEL;

    try {
      const resultado = await ejecutarCli(
        ["--clinica", "kp", "--tab-prueba", "--out", path.join(dir, "salida.json")],
        {
          leerLeads: async () => leadsBase,
          leerMeta: async () => metaBase,
          cliente,
          snapshotDir: path.join(dir, "snapshots"),
        },
      );
      expect(resultado.exitCode).toBe(0);
      expect(cliente._log.hojasAgregadas.some((h) => h.titulo === "MÉTRICAS PRUEBA")).toBe(false);
      expect(cliente._valores(clinica.sheetId, clinica.tabMetricas)).toEqual(tabNormalPrevio);
      const escritas = cliente._valores(clinica.sheetId, "MÉTRICAS PRUEBA");
      expect(escritas[0]).toEqual(CABECERA_METRICAS.map((c) => String(c)));
      expect(escritas.some((f) => f[2] === "TOTAL")).toBe(true);
      const escriturasMetricas = cliente._log.escrituras.filter(
        (e) => !e.rango.includes(TAB_CACHE_CONTACTADOS),
      );
      expect(escriturasMetricas.length).toBeGreaterThan(0);
      expect(escriturasMetricas.every((e) => e.rango.includes("MÉTRICAS PRUEBA"))).toBe(true);
      const snapshot = JSON.parse(
        await readFile(path.join(dir, "snapshots", "snapshot-kp.json"), "utf8"),
      );
      expect(snapshot.tab).toBe("MÉTRICAS PRUEBA");
      const cache = await leerCacheContactados(clinica.sheetId, { cliente });
      expect(cache.get("L1")).toMatchObject({ veredicto: "contactado", metodo: "regla" });
      expect(cache.get("L2")).toMatchObject({ veredicto: "no_contactado", metodo: "regla" });
    } finally {
      process.env = envPrevio;
    }
  });

  it("--tab-prueba crea MÉTRICAS PRUEBA si no existe y publica sin tocar MÉTRICAS", async () => {
    const dir = await tempDir();
    const tabNormalPrevio = [CABECERA_METRICAS.map((c) => String(c))];
    const cliente = crearClienteFalso({
      [clinica.sheetId]: { [clinica.tabMetricas]: tabNormalPrevio },
    });
    const envPrevio = { ...process.env };
    delete process.env.LLM_API_KEY;
    delete process.env.LLM_BASE_URL;
    delete process.env.LLM_MODEL;

    try {
      const resultado = await ejecutarCli(
        ["--clinica", "kp", "--tab-prueba", "--out", path.join(dir, "salida.json")],
        {
          leerLeads: async () => leadsBase,
          leerMeta: async () => metaBase,
          cliente,
          snapshotDir: path.join(dir, "snapshots"),
        },
      );
      expect(resultado.exitCode).toBe(0);
      expect(cliente._log.hojasAgregadas.filter((h) => h.titulo === "MÉTRICAS PRUEBA")).toEqual([
        { sheetId: clinica.sheetId, titulo: "MÉTRICAS PRUEBA" },
      ]);
      expect(cliente._valores(clinica.sheetId, clinica.tabMetricas)).toEqual(tabNormalPrevio);
      const escritas = cliente._valores(clinica.sheetId, "MÉTRICAS PRUEBA");
      expect(escritas[0]).toEqual(CABECERA_METRICAS.map((c) => String(c)));
      expect(escritas.some((f) => f[2] === "TOTAL")).toBe(true);
    } finally {
      process.env = envPrevio;
    }
  });

  it("si una clínica falla sigue con las demás y devuelve exit code distinto de 0 reportando la fallida", async () => {
    const dir = await tempDir();
    const cliente = crearClienteFalso({
      [clinica.sheetId]: { [clinica.tabMetricas]: [CABECERA_METRICAS.map((c) => String(c))] },
      hojaTrinidad: { "MÉTRICAS 2026": [CABECERA_METRICAS.map((c) => String(c))] },
    });
    const envPrevio = { ...process.env };
    delete process.env.LLM_API_KEY;
    delete process.env.LLM_BASE_URL;
    delete process.env.LLM_MODEL;

    try {
      const resultado = await ejecutarCli(
        ["--todas", "--out", path.join(dir, "salida.json")],
        {
          leerLeads: async (c) => {
            if (c.key === "kp") throw new Error("fallo simulado en kp");
            return leadsBase;
          },
          leerMeta: async () => metaBase,
          cliente,
          snapshotDir: path.join(dir, "snapshots"),
        },
      );
      expect(resultado.exitCode).not.toBe(0);
      expect(resultado.errores.map((e) => e.clinica)).toContain("kp");
      expect(resultado.errores.map((e) => e.clinica)).not.toContain("goi");
      expect(resultado.omitidas.map((o) => o.clinica)).toContain("goi");
    } finally {
      process.env = envPrevio;
    }
  });
});
