/**
 * KP Dental · dos sedes, UNA sola pestaña de leads (`LEADS`).
 *
 * Decisión del dueño (2026-12): una única `LEADS` de 34 columnas para toda la
 * clínica. Las pestañas por sede (`🟩 LEADS_MORATALAZ`, `⭕ LEADS_AVASTURIAS`) y
 * la consolidada técnica de 12 columnas quedan congeladas como histórico: la app
 * no las lee, no las escribe y no las nombra. La sede viaja en `DETALLE`, como
 * primer label.
 *
 * Lo que esta prueba protege: que el nombre de la pestaña se escribe UNA vez en
 * el código, que las dos sedes caen en ELLA y en ninguna otra, y que la
 * escritura es una sola fila anclada en A (nunca `values.append`).
 */
import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  KP_SHEET_TAB_LEADS,
  kpDentalAdapter,
  resetKpDentalFetch,
  setKpDentalFetch,
} from "../functions/api/adapters/kp-dental";
import type { FetchLike } from "../functions/api/adapters/sheets";
import type { Env, LeadRow } from "../functions/api/adapters/base";

const SHEET_ID = "1rx9kyOhd6Rv8gg_BVhO3S5zvN95HYpCjwMK6C3nOE4U";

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

const COL = { detalle: 6, nombre: 1, slug: 28 };
const COLUMNA_ID = 27;

interface TablaFalsa {
  header: string[];
  filas: string[][];
}

interface Llamada {
  tipo: "grid" | "valores" | "append";
  tab?: string;
  range?: string;
  body?: any;
}

/**
 * Hoja en memoria con TODAS las pestañas del libro: `LEADS` y las viejas. Las
 * viejas responderían 500 si alguien las tocara, así que «no se escriben» es
 * observable y no una convención.
 */
function hojaFalsa(tabs: Record<string, TablaFalsa>) {
  const llamadas: Llamada[] = [];

  const letraAColumna = (letras: string) => {
    let n = 0;
    for (const ch of letras.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
    return n - 1;
  };

  const fetchFn: FetchLike = async (url, init) => {
    const metodo = init?.method ?? "GET";
    if (url.includes("oauth2.googleapis.com/token")) {
      return Response.json({ access_token: "tok-test", expires_in: 3600 });
    }
    const descodificada = decodeURIComponent(url);
    if (metodo === "GET" && descodificada.includes("includeGridData=true")) {
      const rango = /[?&]ranges=([^&]+)/.exec(descodificada)?.[1] ?? "";
      const tab = rango.split("!")[0].replace(/^'|'$/g, "");
      llamadas.push({ tipo: "grid", tab });
      const tabla = tabs[tab];
      if (!tabla) return new Response("not found", { status: 404 });
      const rowData = [
        { values: tabla.header.map((nombre) => (nombre ? { userEnteredValue: { stringValue: nombre } } : {})) },
        ...tabla.filas.map((celdas) => ({
          values: tabla.header.map((_, i) => (celdas[i] ? { userEnteredValue: { stringValue: celdas[i] } } : {})),
        })),
      ];
      return Response.json({ sheets: [{ properties: { title: tab }, data: [{ rowData }] }] });
    }
    if (descodificada.includes(":append")) {
      llamadas.push({ tipo: "append" });
      return new Response("append prohibido", { status: 500 });
    }
    if (metodo === "PUT") {
      const rango = decodeURIComponent(descodificada.split("/values/")[1]?.split("?")[0] ?? "");
      const body = JSON.parse(String(init?.body));
      llamadas.push({ tipo: "valores", range: rango, body });
      const m = /^'?(.+?)'?!([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(rango);
      if (!m) return new Response("bad range", { status: 400 });
      const tabla = tabs[m[1]];
      if (!tabla) return new Response("not found", { status: 404 });
      const fila = Number(m[3]);
      while (tabla.filas.length < fila - 1) tabla.filas.push([]);
      const celdas = tabla.filas[fila - 2];
      const desde = letraAColumna(m[2]);
      const valores = body.values[0].map((v: unknown) => String(v ?? ""));
      while (celdas.length < desde + valores.length) celdas.push("");
      valores.forEach((valor: string, i: number) => {
        celdas[desde + i] = valor;
      });
      return Response.json({});
    }
    return Response.json({});
  };

  setKpDentalFetch(fetchFn);
  return { llamadas };
}

async function claveDeServicio(): Promise<string> {
  const kp = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const der = await crypto.subtle.exportKey("pkcs8", kp.privateKey);
  const cuerpo = Buffer.from(der).toString("base64").match(/.{1,64}/g)!.join("\n");
  const pem = `-----BEGIN PRIVATE KEY-----\n${cuerpo}\n-----END PRIVATE KEY-----\n`;
  return JSON.stringify({ client_email: "test@proj.iam.gserviceaccount.com", private_key: pem });
}

const env = (sa: string): Env => ({ SHEET_ID_KP_DENTAL: SHEET_ID, GOOGLE_SA_JSON: sa });

const lead: LeadRow = {
  nombre: "Ana Pérez",
  telefono: "+34600111222",
  email: "ana@example.com",
  slug: "moratalaz",
  consent: true,
  clinic: "kp-dental",
  utms: { utm_source: "meta" },
};

/** Las pestañas viejas, con la cabecera que tuvieron (no se deben tocar). */
const TABS_VIEJAS = ["🟩 LEADS_MORATALAZ", "⭕ LEADS_AVASTURIAS", "LEADS_IMPLANTES"];

function libro(): Record<string, TablaFalsa> {
  const tabs: Record<string, TablaFalsa> = { [KP_SHEET_TAB_LEADS]: { header: [...LEADS_HEADER], filas: [] } };
  for (const nombre of TABS_VIEJAS) {
    tabs[nombre] = { header: ["FECHA ENTRADA", "NOMBRE", "MÓVIL"], filas: [] };
  }
  return tabs;
}

const celda = (tabla: TablaFalsa, fila: number, columna: number) => tabla.filas[fila - 2]?.[columna] ?? "";

afterEach(() => {
  resetKpDentalFetch();
});

/* -------------------------------------------------------------------------- *
 * S5 · una sola pestaña, con su nombre escrito una vez.
 * ------------------------------------------------------------------------ */

describe("S5 · la pestaña de KP es una sola y se llama LEADS", () => {
  it("el nombre es literal y es el que declara el contrato", () => {
    expect(KP_SHEET_TAB_LEADS).toBe("LEADS");
  });

  it("el adaptador no nombra ninguna pestaña por sede en su código", () => {
    const fuente = readFileSync(join(__dirname, "..", "functions/api/adapters/kp-dental.ts"), "utf8");
    // Los comentarios pueden contar la historia; el CÓDIGO no puede nombrarlas.
    const codigo = fuente
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .split(/\r?\n/)
      .filter((linea: string) => !linea.trim().startsWith("//") && !linea.trim().startsWith("*"))
      .join("\n");
    for (const vieja of TABS_VIEJAS) {
      expect(codigo, `kp-dental.ts no puede nombrar «${vieja}»`).not.toContain(vieja);
    }
    // Ni siquiera queda una función de enrutado por slug.
    expect(codigo).not.toContain("resolveKpTab");
  });
});

/* -------------------------------------------------------------------------- *
 * S5 · las dos sedes caen en la MISMA pestaña, y sólo en ella.
 * ------------------------------------------------------------------------ */

describe("S5 · escritura en la única pestaña, para las dos sedes", () => {
  for (const [slug, sede] of [
    ["moratalaz", "Sede: Moratalaz"],
    ["av-asturias", "Sede: Av. Asturias"],
  ] as const) {
    it(`/${slug} → ${KP_SHEET_TAB_LEADS} con «${sede}» en DETALLE`, async () => {
      const sa = await claveDeServicio();
      const tabs = libro();
      const { llamadas } = hojaFalsa(tabs);

      await kpDentalAdapter.persistLead({ ...lead, slug }, env(sa));

      const leads = tabs[KP_SHEET_TAB_LEADS];
      expect(leads.filas).toHaveLength(1);
      expect(celda(leads, 2, COL.nombre)).toBe("Ana Pérez");
      expect(celda(leads, 2, COL.slug)).toBe(slug);
      expect(celda(leads, 2, COL.detalle)).toBe(sede);

      // Y en NINGUNA pestaña vieja: se quedan como estaban, vacías.
      for (const vieja of TABS_VIEJAS) expect(tabs[vieja].filas).toHaveLength(0);

      // Todas las peticiones de hoja son de la pestaña nueva.
      const deHoja = llamadas.filter((l) => l.tipo === "grid" || l.tipo === "valores");
      expect(deHoja.length).toBeGreaterThan(0);
      for (const llamada of deHoja) {
        if (llamada.tipo === "grid") expect(llamada.tab).toBe(KP_SHEET_TAB_LEADS);
        else expect(llamada.range?.startsWith(`'${KP_SHEET_TAB_LEADS}'!`)).toBe(true);
      }
    });
  }

  it("escribe UNA fila con UNA petición, anclada en A, y nunca con append", async () => {
    const sa = await claveDeServicio();
    const tabs = libro();
    const { llamadas } = hojaFalsa(tabs);

    await kpDentalAdapter.persistLead(lead, env(sa));

    expect(llamadas.filter((l) => l.tipo === "append")).toHaveLength(0);
    const escrituras = llamadas.filter((l) => l.tipo === "valores");
    expect(escrituras).toHaveLength(1);
    // Anclada en A: el rango empieza en la columna A de la fila calculada.
    expect(escrituras[0].range).toMatch(new RegExp(`^'${KP_SHEET_TAB_LEADS}'!A\\d+:[A-Z]+\\d+$`));
    expect(tabs[KP_SHEET_TAB_LEADS].filas).toHaveLength(1);
  });

  it("la fila va debajo del último NOMBRE de la pestaña, no en la 2 a ciegas", async () => {
    const sa = await claveDeServicio();
    const tabs = libro();
    const existente = LEADS_HEADER.map(() => "");
    existente[COL.nombre] = "Paciente anterior";
    existente[COLUMNA_ID] = "kp-viejo";
    tabs[KP_SHEET_TAB_LEADS].filas.push(existente);
    hojaFalsa(tabs);

    await kpDentalAdapter.persistLead(lead, env(sa));

    expect(celda(tabs[KP_SHEET_TAB_LEADS], 2, COL.nombre)).toBe("Paciente anterior");
    expect(celda(tabs[KP_SHEET_TAB_LEADS], 3, COL.nombre)).toBe("Ana Pérez");
  });

  it("un slug sin sede declarada no inventa una sede en DETALLE", async () => {
    const sa = await claveDeServicio();
    const tabs = libro();
    hojaFalsa(tabs);

    await kpDentalAdapter.persistLead({ ...lead, slug: "impl", situacion: "Quiere implantes" }, env(sa));

    expect(celda(tabs[KP_SHEET_TAB_LEADS], 2, COL.detalle)).toBe("Situación: Quiere implantes");
  });
});
