/**
 * `LEADS` de KP Dental: un solo escritor, y la fila escrita ANCLADA en A.
 *
 * Medición del 2026-11-08 en la hoja real: dos altas por el flujo de dos pasos
 * dejaron sus filas empezando en la columna G y en la N, con la cabecera viva
 * correcta. La causa fue `values.append`: con la pestaña ya ocupada, Google
 * detecta «su» tabla y arranca la escritura fuera de A.
 *
 * Regla del repo (`docs/hojas-estandar.md`): nunca `values.append` en hojas del
 * dueño; la primera fila libre se calcula y la escritura es determinista
 * (`escribirFilaAnclada`). Aquí se fija, además, que el alta escribe UNA sola
 * fila en UNA sola pestaña: la antigua escritura de ingesta desapareció, porque
 * ahora `LEADS` es la única pestaña y sería el mismo lead dos veces.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  KP_LEADS_COLUMN_WARN_KEY,
  KP_SHEET_TAB_LEADS,
  kpDentalAdapter,
  resetKpDentalFetch,
  resolveKpLeadId,
  setKpDentalFetch,
} from "../functions/api/adapters/kp-dental";
import type { FetchLike } from "../functions/api/adapters/sheets";
import { toColLetters } from "../functions/api/adapters/sheets";
import type { Env, LeadRow } from "../functions/api/adapters/base";

const SHEET_ID = "1rx9kyOhd6Rv8gg_BVhO3S5zvN95HYpCjwMK6C3nOE4U";
/** Instante fijo de entrada (10:20 UTC = 11:20 en Madrid). */
const FECHA = "2026-11-06T10:20:30.400Z";

/** Cabecera del estándar (34 columnas, A..AH). */
const LEADS_HEADER = [
  "FECHA",
  "NOMBRE",
  "TELEFONO",
  "EMAIL",
  "ORIGEN",
  "CAMPAÑA",
  "DETALLE",
  "ENVIO WHATSAPP",
  "MOTIVO DE CONSULTA",
  "INTENTO DE CONTACTO #1",
  "INTENTO DE CONTACTO #2",
  "INTENTO DE CONTACTO #3",
  "INTENTO DE CONTACTO #4",
  "FECHA CITA",
  "¿AGENDADO?",
  "RECORDATORIO 24H",
  "¿ACUDIÓ?",
  "¿COMPRÓ?",
  "¿COMPRÓ MÁS?",
  "FORMA DE PAGO",
  "OBSERVACIONES",
  "PRESUPUESTO (€)",
  "ACEPTADO (€)",
  "FACTURACIÓN (€)",
  "ESTADO",
  "ANOTACIONES",
  "",
  "ID",
  "SLUG",
  "UTM_SOURCE",
  "UTM_MEDIUM",
  "UTM_CAMPAIGN",
  "UTM_CONTENT",
  "UTM_TERM",
];

const COL = { nombre: 1, id: 27 };

const lead: LeadRow = {
  nombre: "AUDIT FIX moratalaz",
  telefono: "+34600330001",
  consent: true,
  clinic: "kp-dental",
  slug: "moratalaz",
  utms: { utm_source: "meta" },
};

interface FakeTab {
  header: string[];
  /** Filas de datos desde la fila 2 (pueden ser más angostas que la cabecera). */
  rows: string[][];
}

interface SheetCall {
  kind: "token" | "grid" | "values-put" | "values-append" | "otra";
  tab?: string;
  range?: string;
  body?: unknown;
}

/**
 * Doble de Sheets con la medición del 2026-11-08: un `values.append` sobre una
 * pestaña con filas NO arranca en A (arranca en el borde izquierdo de la tabla
 * que Google detecta). Con el escritor anclado, `append` no se usa nunca.
 */
function fakeSheets(tabs: Record<string, FakeTab>) {
  const calls: SheetCall[] = [];

  const letraAColumna = (letras: string) => {
    let n = 0;
    for (const ch of letras.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
    return n - 1;
  };

  const escribir = (tab: FakeTab, fila: number, columna: number, valores: string[]) => {
    while (tab.rows.length < fila - 1) tab.rows.push([]);
    const celdas = tab.rows[fila - 2];
    while (celdas.length < columna + valores.length) celdas.push("");
    valores.forEach((valor, i) => {
      celdas[columna + i] = valor;
    });
  };

  const fetchFn: FetchLike = async (url, init) => {
    const metodo = init?.method ?? "GET";
    if (url.includes("oauth2.googleapis.com/token")) {
      calls.push({ kind: "token" });
      return Response.json({ access_token: "tok-test", expires_in: 3600 });
    }
    const descodificada = decodeURIComponent(url);
    if (metodo === "GET" && descodificada.includes("includeGridData=true")) {
      const rango = /[?&]ranges=([^&]+)/.exec(descodificada)?.[1] ?? "";
      const [tabRaw, a1] = rango.split("!");
      const tab = tabRaw.replace(/^'|'$/g, "");
      calls.push({ kind: "grid", tab, range: a1 });
      const hoja = tabs[tab];
      if (!hoja) return new Response("not found", { status: 404 });
      const rowData = [
        { values: hoja.header.map((nombre) => (nombre ? { userEnteredValue: { stringValue: nombre } } : {})) },
        ...hoja.rows.map((celdas) => ({
          values: hoja.header.map((_, i) => (celdas[i] ? { userEnteredValue: { stringValue: celdas[i] } } : {})),
        })),
      ];
      return Response.json({ sheets: [{ properties: { title: tab }, data: [{ rowData }] }] });
    }
    if (descodificada.includes(":append")) {
      // Lo único que se registra: con el escritor anclado esto no debe pasar.
      calls.push({ kind: "values-append", tab: descodificada.split("!")[0].replace(/^.*\//, "") });
      return new Response("append prohibido", { status: 500 });
    }
    if (metodo === "PUT") {
      const rango = decodeURIComponent(descodificada.split("/values/")[1]?.split("?")[0] ?? "");
      const body = JSON.parse(String(init?.body)) as { values: string[][] };
      calls.push({ kind: "values-put", range: rango, body });
      const m = /^'?(.+?)'?!([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(rango);
      if (!m) return new Response("bad range", { status: 400 });
      const hoja = tabs[m[1]];
      if (!hoja) return new Response("not found", { status: 404 });
      escribir(hoja, Number(m[3]), letraAColumna(m[2]), body.values[0].map((v) => String(v ?? "")));
      return Response.json({});
    }
    calls.push({ kind: "otra" });
    return Response.json({});
  };

  setKpDentalFetch(fetchFn);
  return { calls };
}

async function makeSaJson(): Promise<string> {
  const kp = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const der = await crypto.subtle.exportKey("pkcs8", kp.privateKey);
  const b64 = Buffer.from(der).toString("base64");
  const pem = `-----BEGIN PRIVATE KEY-----\n${b64.match(/.{1,64}/g)!.join("\n")}\n-----END PRIVATE KEY-----\n`;
  return JSON.stringify({ client_email: "test@proj.iam.gserviceaccount.com", private_key: pem });
}

const env = (sa: string): Env => ({ SHEET_ID_KP_DENTAL: SHEET_ID, GOOGLE_SA_JSON: sa });

/** Una fila vieja y angosta (medida real: la dejó un `append` corrido). */
const FILA_VIEJA_ANGOSTA = ["05/11/2026 09:00", "Paciente anterior", "600111222", "", "", "", "", "", "", "", ""];

const libro = (header: string[] = LEADS_HEADER, rows: string[][] = []): Record<string, FakeTab> => ({
  [KP_SHEET_TAB_LEADS]: { header: [...header], rows },
});

async function run(tabs: Record<string, FakeTab>, row: LeadRow = lead) {
  const sa = await makeSaJson();
  const { calls } = fakeSheets(tabs);
  vi.useFakeTimers({ now: new Date(FECHA) });
  await kpDentalAdapter.persistLead(row, env(sa));
  return { calls, leads: tabs[KP_SHEET_TAB_LEADS] };
}

afterEach(() => {
  vi.useRealTimers();
  resetKpDentalFetch();
});

describe("S2 · el alta se escribe anclada en A, una sola vez", () => {
  it("la escritura EMPIEZA EN A y no usa append", async () => {
    const { calls, leads } = await run(libro(LEADS_HEADER, [FILA_VIEJA_ANGOSTA]));

    expect(calls.filter((call) => call.kind === "values-append")).toHaveLength(0);
    const escrituras = calls.filter((call) => call.kind === "values-put");
    expect(escrituras).toHaveLength(1);
    expect(escrituras[0].range).toBe(`'${KP_SHEET_TAB_LEADS}'!A3:${toColLetters(LEADS_HEADER.length)}3`);
    // Y la fila quedó donde dice el rango, no corrida.
    expect(leads.rows[1][COL.nombre]).toBe(lead.nombre);
  });

  it("la fila se calcula: debajo del último NOMBRE, no debajo del último con algo", async () => {
    // La fila vieja tiene un resto en la columna del enlace de la clínica: eso no
    // es un lead y no puede empujar el alta al fondo.
    const conResto = [...FILA_VIEJA_ANGOSTA];
    conResto[7] = "=HYPERLINK(...)";
    const { calls } = await run(libro(LEADS_HEADER, [conResto]));

    expect(calls.find((call) => call.kind === "values-put")?.range).toBe(
      `'${KP_SHEET_TAB_LEADS}'!A3:${toColLetters(LEADS_HEADER.length)}3`,
    );
  });

  it("presupuesto: UNA lectura de 2.000 filas como máximo y UNA escritura", async () => {
    const { calls } = await run(libro(LEADS_HEADER, [FILA_VIEJA_ANGOSTA]));

    const lecturas = calls.filter((call) => call.kind === "grid");
    expect(lecturas).toHaveLength(1);
    expect(lecturas[0].range).toMatch(/^A1:[A-Z]+2000$/);
    expect(calls.filter((call) => call.kind === "values-put")).toHaveLength(1);
    expect(calls.length).toBeLessThanOrEqual(4); // token + lectura + escritura (+ margen)
  });

  it("un reintento del mismo lead no escribe una segunda fila (dedup por ID)", async () => {
    const { leads } = await run(libro(LEADS_HEADER, []));
    expect(leads.rows).toHaveLength(1);
    const escrito = leads.rows[0];

    const { calls } = await run(libro(LEADS_HEADER, [escrito]));

    expect(calls.filter((call) => call.kind === "values-put")).toHaveLength(0);
    expect(leads.rows).toHaveLength(1);
    expect(escrito[COL.id]).toBe(resolveKpLeadId(lead));
  });

  it("escribe el lead una sola vez: la pestaña de ingesta ya no existe como destino", async () => {
    const tabs = libro(LEADS_HEADER, []);
    const { calls } = await run(tabs);

    const pestanas = new Set(calls.filter((call) => call.kind === "grid").map((call) => call.tab));
    expect([...pestanas]).toEqual([KP_SHEET_TAB_LEADS]);
  });
});

describe("S2 · degradar en vez de abortar", () => {
  it("sin la columna del teléfono escribe el resto y AVISA (no aborta)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const header = LEADS_HEADER.filter((nombre) => nombre !== "TELEFONO");
    const { leads } = await run(libro(header, []));

    expect(leads.rows).toHaveLength(1);
    expect(leads.rows[0][COL.nombre]).toBe(lead.nombre);
    const aviso = warn.mock.calls.find((args) => args[0] === KP_LEADS_COLUMN_WARN_KEY);
    expect(aviso?.[1]).toEqual(["TELEFONO"]);
    warn.mockRestore();
  });

  it("con la cabecera completa no avisa", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await run(libro(LEADS_HEADER, []));

    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("una fila 1 vacía sí corta: no hay ninguna columna donde alinear", async () => {
    const sa = await makeSaJson();
    fakeSheets(libro([], []));

    await expect(kpDentalAdapter.persistLead(lead, env(sa))).rejects.toThrow(
      /sheets_header_mismatch:LEADS empty header/,
    );
  });
});
