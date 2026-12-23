import { describe, expect, it } from "vitest";
import crypto, { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { obtenerClinica } from "../metricas/clinicas.mjs";
import {
  COLUMNAS_LEADS,
  claveLead,
  deduplicarLeads,
  leerLeadsDeTablas,
  leerTablaLeads,
  normalizarCabecera,
  obtenerTokenGoogle,
  parsearFecha,
  parsearFlag,
  parsearImporte,
  resolverColumnas,
  resumenFunnel,
} from "../metricas/leads.mjs";

/**
 * Fixtures SINTÉTICOS: personas, teléfonos y fechas inventadas. Ningún dato
 * real de leads entra al repo.
 */
describe("metricas/leads · cabeceras y mapeo por nombre", () => {
  it("normaliza espacios, mayúsculas, acentos y signos de la cabecera", () => {
    expect(normalizarCabecera(" ¿ AGENDADO ? ")).toBe("AGENDADO");
    expect(normalizarCabecera("presupuesto (€)")).toBe("PRESUPUESTO");
    expect(normalizarCabecera("¿Acudió?")).toBe("ACUDIO");
  });

  it("mapea por nombre de cabecera aunque las columnas vengan desordenadas", () => {
    const cabecera = [
      "OBSERVACIONES",
      "TELEFONO",
      "¿ACUDIÓ?",
      "FECHA",
      "NOMBRE",
      "PRESUPUESTO (€)",
      "¿AGENDADO?",
      "UTM_CAMPAIGN",
      "CAMPAÑA",
      "ACEPTADO (€)",
      "FACTURACIÓN (€)",
      "INTENTO DE CONTACTO #2",
      "INTENTO DE CONTACTO #1",
      "ESTADO",
    ];
    const valores = [
      cabecera,
      [
        "nota de prueba",
        "+34 600 000 001",
        "Sí",
        "10/12/2026 09:15",
        "Persona Sintética",
        "3.700,00 €",
        "Sí",
        "111",
        "CAMPAÑA SINTÉTICA",
        "3700",
        "",
        "segundo intento",
        "primer intento",
        "abierto",
      ],
    ];
    const { columnas, leads } = leerTablaLeads(valores, { tab: "LEADS" });
    expect(columnas.nombre).toBe(4);
    expect(columnas.telefono).toBe(1);
    expect(columnas.fecha).toBe(3);
    expect(columnas.agendado).toBe(6);
    expect(columnas.acudio).toBe(2);
    expect(columnas.presupuesto).toBe(5);
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({
      fecha: "2026-12-10",
      nombre: "Persona Sintética",
      telefono: "+34 600 000 001",
      utmCampaign: "111",
      campana: "CAMPAÑA SINTÉTICA",
      agendado: "Sí",
      acudio: "Sí",
      presupuesto: 3700,
      aceptado: 3700,
      facturado: null,
      intentos: ["primer intento", "segundo intento"],
      observaciones: "nota de prueba",
      estado: "abierto",
    });
  });

  it("tolera cabeceras de Fades con espacios y sin UTM_CAMPAIGN", () => {
    const fades = obtenerClinica("fades");
    const valores = [
      ["FECHA ENTRADA", "NOMBRE", "MÓVIL", "¿ AGENDADO ?", "¿ ACUDIÓ ?", "PRESUPUESTO (€)", "CAMPAÑA"],
      ["2026-12-01T10:00:00.000Z", "Persona Fades", "600111222", "Sí", "No, cancela", "1.250,50 €", "FADES | IMPLANTES"],
    ];
    const { leads } = leerTablaLeads(valores, { tab: "LEADS_IMPLANTES", columnas: fades.columnas });
    expect(leads[0]).toMatchObject({
      fecha: "2026-12-01",
      telefono: "600111222",
      utmCampaign: null,
      agendado: "Sí",
      acudio: "No",
      presupuesto: 1250.5,
      campana: "FADES | IMPLANTES",
    });
  });

  it("resuelve columnas ausentes como null sin adivinar posiciones", () => {
    const { columnas } = leerTablaLeads([["NOMBRE"], ["Persona Sin Telefono"]], { tab: "LEADS" });
    expect(columnas.telefono).toBeUndefined();
    expect(columnas.fecha).toBeUndefined();
    expect(resolverColumnas(["NOMBRE"], COLUMNAS_LEADS).presupuesto).toBeUndefined();
  });
});

describe("metricas/leads · flags, importes y fechas", () => {
  it("parsea Sí, No (incluso con texto), '-' y vacío", () => {
    expect(parsearFlag("Sí")).toBe("Sí");
    expect(parsearFlag("SI")).toBe("Sí");
    expect(parsearFlag("No")).toBe("No");
    expect(parsearFlag("No, no avisa")).toBe("No");
    expect(parsearFlag("No, reagenda")).toBe("No");
    expect(parsearFlag("-")).toBeNull();
    expect(parsearFlag("")).toBeNull();
  });

  it("parsea importes en formato español y plano, y devuelve null si no es número", () => {
    expect(parsearImporte("3.700,00 €")).toBe(3700);
    expect(parsearImporte("3700")).toBe(3700);
    expect(parsearImporte("3700")).toBe(3700);
    expect(parsearImporte("1.750")).toBe(1750);
    expect(parsearImporte("50,00 €")).toBe(50);
    expect(parsearImporte("")).toBeNull();
    expect(parsearImporte("NO")).toBeNull();
    expect(parsearImporte("SE LO PIENSA")).toBeNull();
    expect(parsearImporte("-")).toBeNull();
  });

  it("parsea fechas dd/mm/yyyy, ISO y serial de Sheets", () => {
    expect(parsearFecha("10/12/2026 09:15")).toBe("2026-12-10");
    expect(parsearFecha("2026-12-10T10:00:00.000Z")).toBe("2026-12-10");
    expect(parsearFecha(46071)).toBe("2026-02-18");
    expect(parsearFecha("fecha inválida")).toBeNull();
    expect(parsearFecha("")).toBeNull();
  });
});

describe("metricas/leads · claveLead estable sin ID", () => {
  it("deriva la misma clave de teléfono, fecha y nombre normalizados y distinta si cambian", () => {
    const a = claveLead({ telefono: "+34 600 123 456", fecha: "2026-12-10", nombre: "  María  Peña " });
    const b = claveLead({ telefono: "600123456", fecha: "2026-12-10", nombre: "maria pena" });
    const c = claveLead({ telefono: "600123457", fecha: "2026-12-10", nombre: "maria pena" });
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it("usa el ID cuando viene y devuelve null si faltan todos los datos", () => {
    expect(claveLead({ id: "L9", telefono: "600000001" })).toBe("L9");
    expect(claveLead({ telefono: null, fecha: null, nombre: null })).toBeNull();
    expect(claveLead({ telefono: "-", fecha: "", nombre: "  " })).toBeNull();
  });

  it("normalizarLead asigna lead.clave aunque la fila no traiga ID", () => {
    const { leads } = leerTablaLeads(
      [
        ["ID", "FECHA", "NOMBRE", "TELEFONO"],
        ["", "2026-12-10", "Persona Sin Id", "600000123"],
      ],
      { tab: "LEADS" },
    );
    expect(leads[0].id).toBeNull();
    expect(leads[0].clave).toMatch(/^[0-9a-f]{16}$/);
    expect(leads[0].clave).toBe(
      claveLead({ telefono: "600000123", fecha: "2026-12-10", nombre: "Persona Sin Id" }),
    );
  });
});

describe("metricas/leads · funnel y dedupe", () => {
  const cabecera = [
    "FECHA",
    "NOMBRE",
    "TELEFONO",
    "¿AGENDADO?",
    "¿ACUDIÓ?",
    "PRESUPUESTO (€)",
    "ACEPTADO (€)",
    "FACTURACIÓN (€)",
  ];
  const filas = [
    cabecera,
    ["2026-12-01", "Persona Uno", "600000001", "Sí", "Sí", "3.700,00 €", "3700", "3700"],
    ["2026-12-02", "Persona Dos", "600000002", "Sí", "-", "500", "", ""],
    ["2026-12-03", "Persona Tres", "600000003", "Sí", "No, cancela", "", "", ""],
    ["2026-12-04", "Persona Cuatro", "600000004", "No", "", "0", "0", "0"],
  ];

  it("cuenta el funnel con Sí/No/'-' y los importes", () => {
    const { leads } = leerTablaLeads(filas, { tab: "LEADS" });
    const funnel = resumenFunnel(leads);
    expect(funnel).toEqual({
      leads: 4,
      agendados: 3,
      asistencias: 1,
      pendientes: 1,
      inasistencias: 1,
      presupuestosEntregados: 2,
      presupuestosAceptados: 1,
      presupuestado: 4200,
      aceptado: 3700,
      facturado: 3700,
    });
  });

  it("cuenta 'No, reagenda' como pendiente y no como inasistencia", () => {
    const tabla = [
      ["FECHA", "NOMBRE", "TELEFONO", "¿AGENDADO?", "¿ACUDIÓ?"],
      ["2026-12-10", "Persona Reagenda", "600000011", "Sí", "No, reagenda"],
      ["2026-12-11", "Persona No Avisa", "600000012", "Sí", "No, no avisa"],
    ];
    const { leads } = leerTablaLeads(tabla, { tab: "LEADS" });
    const funnel = resumenFunnel(leads);
    expect(funnel).toMatchObject({
      agendados: 2,
      asistencias: 0,
      inasistencias: 1,
      pendientes: 1,
    });

    const soloReagenda = resumenFunnel(leads.slice(0, 1));
    expect(soloReagenda).toMatchObject({
      agendados: 1,
      asistencias: 0,
      inasistencias: 0,
      pendientes: 1,
    });
  });

  it("deduplica por últimos 9 dígitos del móvil sin colapsar filas sin teléfono", () => {
    const tabla = [
      ["FECHA", "NOMBRE", "TELEFONO"],
      ["2026-12-01", "Persona A", "+34 600 123 456"],
      ["2026-12-01", "Persona A repetida", "34600123456"],
      ["2026-12-02", "Persona B", "600123457"],
      ["2026-12-03", "Persona C sin teléfono", ""],
      ["2026-12-04", "Persona D sin teléfono", ""],
    ];
    const { leads } = leerTablaLeads(tabla, { tab: "LEADS" });
    expect(leads).toHaveLength(5);
    expect(deduplicarLeads(leads)).toHaveLength(4);
    expect(deduplicarLeads(leads).map((l: { nombre: string }) => l.nombre)).toEqual([
      "Persona A",
      "Persona B",
      "Persona C sin teléfono",
      "Persona D sin teléfono",
    ]);
  });

  it("combina varias pestañas (Fades) y deduplica entre ellas", () => {
    const fades = obtenerClinica("fades");
    const tab1 = [
      ["FECHA ENTRADA", "NOMBRE", "MÓVIL"],
      ["2026-12-01", "Persona Fades", "+34 600 222 333"],
    ];
    const tab2 = [
      ["FECHA", "NOMBRE", "TELEFONO"],
      ["2026-12-02", "Persona Fades Duplicada", "600222333"],
      ["2026-12-03", "Persona Nueva", "600222334"],
    ];
    const leads = leerLeadsDeTablas(
      [
        { tab: "LEADS_IMPLANTES", values: tab1 },
        { tab: "LEADS SD KIDS", values: tab2 },
      ],
      fades,
    );
    expect(leads).toHaveLength(2);
    expect(leads.map((l: { nombre: string }) => l.nombre)).toEqual(["Persona Fades", "Persona Nueva"]);
  });
});

describe("metricas/leads · token de Google por service account u OAuth local", () => {
  function crearSaJson() {
    const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    return JSON.stringify({
      client_email: "metricas@proyecto.iam.gserviceaccount.com",
      private_key: pem,
    });
  }

  function rutaUnica(nombre: string) {
    return path.join(os.tmpdir(), `metricas-token-${nombre}-${randomUUID()}`, "google-token.json");
  }

  it("con GOOGLE_SA_JSON mantiene el JWT de service account sin leer el token local", async () => {
    const sa = crearSaJson();
    const pedidos: Array<{ url: string; body: string }> = [];
    let lecturasLocales = 0;

    const token = await obtenerTokenGoogle({
      env: { GOOGLE_SA_JSON: sa },
      leerArchivo: () => {
        lecturasLocales += 1;
        throw new Error("no debe leer el token local");
      },
      fetch: async (url: string, init: { body?: unknown }) => {
        pedidos.push({ url, body: String(init.body) });
        return new Response(JSON.stringify({ access_token: "token-sa" }), { status: 200 });
      },
      ahora: () => 1_800_000_000_000,
    });

    expect(token).toBe("token-sa");
    expect(lecturasLocales).toBe(0);
    expect(pedidos).toHaveLength(1);
    expect(pedidos[0].url).toBe("https://oauth2.googleapis.com/token");
    const body = new URLSearchParams(pedidos[0].body);
    expect(body.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer");
    expect(body.get("assertion")).toMatch(/^[^.]+\./);
  });

  it("token OAuth local vigente devuelve access_token sin tocar la red", async () => {
    const ruta = rutaUnica("vigente");
    const ahora = 1_800_000_000_000;
    let llamadasRed = 0;
    const leidas: string[] = [];

    const token = await obtenerTokenGoogle({
      env: { GOOGLE_TOKEN_FILE: ruta },
      leerArchivo: (archivo: string) => {
        leidas.push(archivo);
        return JSON.stringify({
          access_token: "token-vigente",
          expiry: ahora + 2 * 60 * 60 * 1000,
          refresh_token: "refresh-local",
        });
      },
      fetch: async () => {
        llamadasRed += 1;
        throw new Error("no debe llamar a la red");
      },
      ahora: () => ahora,
    });

    expect(token).toBe("token-vigente");
    expect(llamadasRed).toBe(0);
    expect(leidas).toEqual([ruta]);
  });

  it("token OAuth local vencido refresca contra token_uri con el cuerpo esperado", async () => {
    const ruta = rutaUnica("vencido");
    const rutaCliente = path.join(path.dirname(ruta), "google-client.json");
    const ahora = 1_800_000_000_000;
    const archivos = new Map<string, string>([
      [
        ruta,
        JSON.stringify({
          access_token: "token-viejo",
          expiry: ahora - 1000,
          refresh_token: "refresh-local",
        }),
      ],
      [
        rutaCliente,
        JSON.stringify({
          installed: {
            client_id: "cliente-id",
            client_secret: "cliente-secreto",
            token_uri: "https://oauth.ejemplo.test/token",
          },
        }),
      ],
    ]);
    const leidas: string[] = [];
    const pedidos: Array<{ url: string; method: string; headers: unknown; body: string }> = [];

    const token = await obtenerTokenGoogle({
      env: { GOOGLE_TOKEN_FILE: ruta },
      leerArchivo: (archivo: string) => {
        leidas.push(archivo);
        return archivos.get(archivo) ?? "";
      },
      fetch: async (url: string, init: { method?: string; headers?: unknown; body?: unknown }) => {
        pedidos.push({ url, method: String(init.method), headers: init.headers, body: String(init.body) });
        return new Response(
          JSON.stringify({ access_token: "token-nuevo", expires_in: 3600 }),
          { status: 200 },
        );
      },
      ahora: () => ahora,
    });

    expect(token).toBe("token-nuevo");
    expect(leidas).toEqual([ruta, rutaCliente]);
    expect(pedidos).toHaveLength(1);
    expect(pedidos[0].url).toBe("https://oauth.ejemplo.test/token");
    expect(pedidos[0].method).toBe("POST");
    expect(pedidos[0].headers).toMatchObject({
      "content-type": "application/x-www-form-urlencoded",
    });
    const body = new URLSearchParams(pedidos[0].body);
    expect(body.get("grant_type")).toBe("refresh_token");
    expect(body.get("client_id")).toBe("cliente-id");
    expect(body.get("client_secret")).toBe("cliente-secreto");
    expect(body.get("refresh_token")).toBe("refresh-local");
  });

  it("token vencido sin token_uri usa el endpoint OAuth de Google por defecto", async () => {
    const ruta = rutaUnica("default-uri");
    const rutaCliente = path.join(path.dirname(ruta), "google-client.json");
    const ahora = 1_800_000_000_000;
    const archivos = new Map<string, string>([
      [
        ruta,
        JSON.stringify({ access_token: "viejo", expiry: ahora, refresh_token: "refresh-local" }),
      ],
      [
        rutaCliente,
        JSON.stringify({ installed: { client_id: "cid", client_secret: "sec" } }),
      ],
    ]);
    let urlPedida = "";

    const token = await obtenerTokenGoogle({
      env: { GOOGLE_TOKEN_FILE: ruta },
      leerArchivo: (archivo: string) => archivos.get(archivo) ?? "",
      fetch: async (url: string) => {
        urlPedida = url;
        return new Response(JSON.stringify({ access_token: "nuevo" }), { status: 200 });
      },
      ahora: () => ahora,
    });

    expect(token).toBe("nuevo");
    expect(urlPedida).toBe("https://oauth2.googleapis.com/token");
  });

  it("sin GOOGLE_SA_JSON ni token OAuth local da un error claro con la ruta", async () => {
    const ruta = rutaUnica("ausente");
    let error: Error | null = null;

    try {
      await obtenerTokenGoogle({
        env: { GOOGLE_TOKEN_FILE: ruta },
        leerArchivo: () => {
          const fallo = new Error("ENOENT");
          (fallo as NodeJS.ErrnoException).code = "ENOENT";
          throw fallo;
        },
        fetch: async () => {
          throw new Error("no debe llamar a la red");
        },
        ahora: () => 1_800_000_000_000,
      });
    } catch (e) {
      error = e as Error;
    }

    expect(error).toBeInstanceOf(Error);
    expect(error?.message).toContain("GOOGLE_SA_JSON");
    expect(error?.message).toContain(ruta);
  });

  it("sin GOOGLE_TOKEN_FILE usa LOCALAPPDATA/gentle-ai/google-token.json", async () => {
    const base = path.join(os.tmpdir(), `metricas-localappdata-${randomUUID()}`);
    const esperada = path.join(base, "gentle-ai", "google-token.json");
    const ahora = 1_800_000_000_000;
    const leidas: string[] = [];

    const token = await obtenerTokenGoogle({
      env: { LOCALAPPDATA: base },
      leerArchivo: (archivo: string) => {
        leidas.push(archivo);
        return JSON.stringify({ access_token: "token-localappdata", expiry: ahora + 3600_000 });
      },
      fetch: async () => {
        throw new Error("no debe llamar a la red");
      },
      ahora: () => ahora,
    });

    expect(token).toBe("token-localappdata");
    expect(leidas).toEqual([esperada]);
  });

  it("cachea el token en memoria: el segundo llamado no vuelve a leer ni refrescar", async () => {
    const ruta = rutaUnica("cache");
    const rutaCliente = path.join(path.dirname(ruta), "google-client.json");
    const ahora = 1_800_000_000_000;
    const archivos = new Map<string, string>([
      [
        ruta,
        JSON.stringify({ access_token: "viejo", expiry: ahora - 1000, refresh_token: "refresh-cache" }),
      ],
      [
        rutaCliente,
        JSON.stringify({ installed: { client_id: "cid", client_secret: "sec" } }),
      ],
    ]);
    let lecturas = 0;
    let llamadasRed = 0;

    const opciones = {
      env: { GOOGLE_TOKEN_FILE: ruta },
      leerArchivo: (archivo: string) => {
        lecturas += 1;
        return archivos.get(archivo) ?? "";
      },
      fetch: async () => {
        llamadasRed += 1;
        return new Response(JSON.stringify({ access_token: "token-cacheado", expires_in: 3600 }), {
          status: 200,
        });
      },
      ahora: () => ahora,
    };

    expect(await obtenerTokenGoogle(opciones)).toBe("token-cacheado");
    expect(await obtenerTokenGoogle(opciones)).toBe("token-cacheado");
    expect(lecturas).toBe(2);
    expect(llamadasRed).toBe(1);
  });
});
