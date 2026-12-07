/**
 * El `DETALLE` se escribe con su nota, o no se escribe.
 *
 * Decisión del dueño: el texto largo se lee al pasar el ratón, sin ensanchar la
 * columna ni hacer crecer la fila. Y el que escribe la celda es el mismo que
 * escribe la nota: un solo camino (`escribirDetalle`), para que un alta que se
 * completa en el cuestionario no se quede sin nota.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  anotarDetalleEnFila,
  escribirDetalle,
  escribirFilaAnclada,
} from "../functions/api/adapters/sheets";
import type { FetchLike } from "../functions/api/adapters/sheets";
import { barbaraLizaurAdapter, setBarbaraLizaurFetch } from "../functions/api/adapters/barbara-lizaur";
import { goiAdapter, setGoiFetch } from "../functions/api/adapters/goi";
import { kpDentalAdapter, setKpDentalFetch } from "../functions/api/adapters/kp-dental";
import { laheraDentalAdapter, setLaheraDentalFetch } from "../functions/api/adapters/lahera-dental";
import {
  setTrinidadFonollaFetch,
  trinidadFonollaAdapter,
} from "../functions/api/adapters/trinidad-fonolla";
import { encodeTrinidadAnswers } from "../src/lib/trinidad-questionnaire";
import type { Env, LeadRow } from "../functions/api/adapters/base";

// Un libro por prueba: el `sheetId` de la pestaña se cachea por proceso, y
// compartir libro entre casos haría que el segundo no pidiera nada.
const HOJA = (sufijo: string) => `1uVF-k7fEGRcvWmUTMK9o6HusdmPIPn61Sntg7wEop-${sufijo}`;
const CABECERA = ["ID", "NOMBRE", "DETALLE", "TELEFONO"];
const VALORES = ["ld-1", "Ana", "Sede: Moratalaz · método de pago: Financia", "600111222"];

function doble({ conPestana = true } = {}) {
  const notas: Array<Record<string, any>> = [];
  const filas: Array<{ values: string[][] }> = [];
  // Lecturas de las propiedades del libro (de donde sale el `gid` de la pestaña).
  const pestanas: string[] = [];
  const fetchFn: FetchLike = async (url, init) => {
    if (url.includes("fields=") && url.includes("/v4/spreadsheets/")) {
      pestanas.push(url);
      if (!conPestana) return new Response("boom", { status: 500 });
      return Response.json({ sheets: [{ properties: { title: "LEADS", sheetId: 1234 } }] });
    }
    if (init?.method === "PUT") {
      filas.push(JSON.parse(String(init?.body)));
      return Response.json({});
    }
    if (url.includes(":batchUpdate")) {
      notas.push(JSON.parse(String(init?.body)));
      return Response.json({});
    }
    return Response.json({});
  };
  return { fetchFn, notas, filas, pestanas };
}

describe("la nota de DETALLE", () => {
  it("se escribe en la celda de DETALLE de la fila del alta, con su texto", async () => {
    const { fetchFn, notas, filas } = doble();
    const fila = await escribirFilaAnclada({
      fetchFn,
      accessToken: "tok",
      sheetId: HOJA("a"),
      tab: "LEADS",
      header: CABECERA,
      rows: [],
      valores: VALORES,
      warningKey: "prueba",
    });
    expect(fila).toBe(2);
    expect(notas).toHaveLength(1);
    const peticion = notas[0].requests[0].updateCells;
    expect(peticion.range).toEqual({ sheetId: 1234, startRowIndex: 1, endRowIndex: 2, startColumnIndex: 2, endColumnIndex: 3 });
    // La nota lleva los trozos uno por línea y cada renglón en mayúscula.
    expect(peticion.rows[0].values[0].note).toBe("Sede: Moratalaz\nMétodo de pago: Financia");
    expect(peticion.fields).toBe("note");
    // Y la celda se escribe con los mismos trozos separados por « · » y en mayúscula.
    expect(filas[0].values[0][2]).toBe("Sede: Moratalaz · Método de pago: Financia");
  });

  it("si la hoja no expone su pestaña, el alta se escribe igual y sin nota", async () => {
    const { fetchFn, notas } = doble({ conPestana: false });
    const fila = await escribirFilaAnclada({
      fetchFn,
      accessToken: "tok",
      sheetId: HOJA("b"),
      tab: "LEADS",
      header: CABECERA,
      rows: [],
      valores: VALORES,
      warningKey: "prueba",
    });
    expect(fila).toBe(2);
    expect(notas).toHaveLength(0);
  });

  it("si el alta no trae DETALLE no se escribe nota", async () => {
    const { fetchFn, notas } = doble();
    await escribirFilaAnclada({
      fetchFn,
      accessToken: "tok",
      sheetId: HOJA("c"),
      tab: "LEADS",
      header: CABECERA,
      rows: [],
      valores: ["ld-2", "Luis", "", "600111333"],
      warningKey: "prueba",
    });
    expect(notas).toHaveLength(0);
  });
});

describe("la nota cuando el DETALLE llega en el segundo paso", () => {
  it("escribe la nota con el texto ya resuelto, aunque no haya fila completa", async () => {
    const notas: Array<Record<string, any>> = [];
    const fetchFn: FetchLike = async (url, init) => {
      if (url.includes("fields=")) {
        return Response.json({ sheets: [{ properties: { title: "LEADS", sheetId: 77 } }] });
      }
      notas.push(JSON.parse(String(init?.body)));
      return Response.json({});
    };
    await anotarDetalleEnFila({
      fetchFn,
      accessToken: "tok",
      sheetId: HOJA("segundo-paso"),
      tab: "LEADS",
      header: CABECERA,
      textoDetalle: "Sede: Moratalaz " + String.fromCharCode(183) + " nómina: Sí",
      fila: 5,
    });
    expect(notas).toHaveLength(1);
    const peticion = notas[0].requests[0].updateCells;
    expect(peticion.range.startRowIndex).toBe(4);
    expect(peticion.rows[0].values[0].note).toBe("Sede: Moratalaz" + String.fromCharCode(10) + "Nómina: Sí");
  });
});

/* -------------------------------------------------------------------------- *
 * T1 · `escribirDetalle`: la celda y su nota, del mismo sitio.
 * ------------------------------------------------------------------------ */

describe("escribirDetalle", () => {
  it("normaliza y escribe la celda y la nota de la columna DETALLE", async () => {
    const { fetchFn, notas, filas } = doble();
    const escrito = await escribirDetalle({
      fetchFn,
      accessToken: "tok",
      sheetId: HOJA("helper"),
      tab: "LEADS",
      header: CABECERA,
      fila: 4,
      texto: "sede: Moratalaz · nómina: sí",
    });
    expect(escrito).toBe(true);
    // La celda: trozos con « · » y cada renglón en mayúscula.
    expect(filas).toHaveLength(1);
    expect(filas[0].values).toEqual([["Sede: Moratalaz · Nómina: sí"]]);
    // La nota: los mismos trozos, uno por línea.
    expect(notas).toHaveLength(1);
    const peticion = notas[0].requests[0].updateCells;
    expect(peticion.range.startRowIndex).toBe(3);
    expect(peticion.range.startColumnIndex).toBe(2);
    expect(peticion.rows[0].values[0].note).toBe("Sede: Moratalaz\nNómina: sí");
  });

  it("si la pestaña no expone su gid la nota no se escribe y el dato sí", async () => {
    const { fetchFn, notas, filas } = doble({ conPestana: false });
    const escrito = await escribirDetalle({
      fetchFn,
      accessToken: "tok",
      sheetId: HOJA("helper-sin-gid"),
      tab: "LEADS",
      header: CABECERA,
      fila: 4,
      texto: "Sede: Moratalaz",
    });
    expect(escrito).toBe(true);
    expect(filas).toHaveLength(1);
    expect(notas).toHaveLength(0);
  });

  it("si el DETALLE llega vacío no escribe ni celda ni nota", async () => {
    const { fetchFn, notas, filas } = doble();
    const escrito = await escribirDetalle({
      fetchFn,
      accessToken: "tok",
      sheetId: HOJA("helper-vacio"),
      tab: "LEADS",
      header: CABECERA,
      fila: 4,
      texto: "",
    });
    expect(escrito).toBe(true);
    expect(filas).toHaveLength(0);
    expect(notas).toHaveLength(0);
  });

  it("si la fila 1 no declara DETALLE no escribe nada y lo dice", async () => {
    const { fetchFn, notas, filas } = doble();
    const escrito = await escribirDetalle({
      fetchFn,
      accessToken: "tok",
      sheetId: HOJA("helper-sin-columna"),
      tab: "LEADS",
      header: ["ID", "NOMBRE", "TELEFONO"],
      fila: 4,
      texto: "Sede: Moratalaz",
    });
    expect(escrito).toBe(false);
    expect(filas).toHaveLength(0);
    expect(notas).toHaveLength(0);
  });

  it("si la escritura del dato falla, el error llega al llamador (como hoy)", async () => {
    const fetchFn: FetchLike = async (url) => {
      if (url.includes("fields=")) {
        return Response.json({ sheets: [{ properties: { title: "LEADS", sheetId: 1234 } }] });
      }
      return new Response("boom", { status: 500 });
    };
    await expect(
      escribirDetalle({
        fetchFn,
        accessToken: "tok",
        sheetId: HOJA("helper-fallo"),
        tab: "LEADS",
        header: CABECERA,
        fila: 4,
        texto: "Sede: Moratalaz",
      }),
    ).rejects.toThrow(/sheets_update_failed/);
  });
});

/* -------------------------------------------------------------------------- *
 * T2 bis · Las filas de prueba (`SMOKE …`) no pagan la nota.
 *
 * La fila del smoke se borra a los minutos: su nota no tiene lector y es una
 * segunda escritura que se come la cuota de Google Sheets (los 429 que dejaban
 * el smoke en rojo intermitente). El dato de la celda se escribe igual.
 * ------------------------------------------------------------------------ */

describe("la nota de una fila de prueba", () => {
  it("no se pide para una fila SMOKE, y la celda del DETALLE se escribe igual", async () => {
    const { fetchFn, notas, filas, pestanas } = doble();
    const fila = await escribirFilaAnclada({
      fetchFn,
      accessToken: "tok",
      sheetId: HOJA("smoke-sin-nota"),
      tab: "LEADS",
      header: CABECERA,
      rows: [],
      valores: ["ld-smoke", "SMOKE QA", "sede: Moratalaz · nómina: sí", "600111444"],
      warningKey: "prueba",
    });
    expect(fila).toBe(2);
    // El dato sí: la fila entera, con el DETALLE normalizado en su columna.
    expect(filas).toHaveLength(1);
    expect(filas[0].values[0][2]).toBe("Sede: Moratalaz · Nómina: sí");
    // La nota no: ni la escritura ni la lectura del gid que la precede.
    expect(notas).toHaveLength(0);
    expect(pestanas).toHaveLength(0);
  });

  it("tampoco se pide cuando el DETALLE llega en el segundo paso", async () => {
    const { fetchFn, notas, filas, pestanas } = doble();
    const escrito = await escribirDetalle({
      fetchFn,
      accessToken: "tok",
      sheetId: HOJA("smoke-segundo-paso"),
      tab: "LEADS",
      header: CABECERA,
      fila: 4,
      texto: "sede: Moratalaz",
      nombre: "SMOKE QA",
    });
    expect(escrito).toBe(true);
    expect(filas).toHaveLength(1);
    expect(notas).toHaveLength(0);
    expect(pestanas).toHaveLength(0);
  });

  it("se pide igual para una fila normal (el `nombre` no es de prueba)", async () => {
    const { fetchFn, notas, filas } = doble();
    const escrito = await escribirDetalle({
      fetchFn,
      accessToken: "tok",
      sheetId: HOJA("normal-con-nota"),
      tab: "LEADS",
      header: CABECERA,
      fila: 4,
      texto: "sede: Moratalaz",
      nombre: "Ana",
    });
    expect(escrito).toBe(true);
    expect(filas).toHaveLength(1);
    expect(notas).toHaveLength(1);
  });

  it("una fila normal del alta sigue dejando su nota (el alta no cambia)", async () => {
    const { fetchFn, notas } = doble();
    await escribirFilaAnclada({
      fetchFn,
      accessToken: "tok",
      sheetId: HOJA("normal-alta"),
      tab: "LEADS",
      header: CABECERA,
      rows: [],
      valores: ["ld-3", "Ana", "sede: Moratalaz", "600111555"],
      warningKey: "prueba",
    });
    expect(notas).toHaveLength(1);
  });
});

/* -------------------------------------------------------------------------- *
 * T3 · Guarda: ningún adaptador escribe la celda del DETALLE a mano.
 * ------------------------------------------------------------------------ */

const DIR_ADAPTADORES = join(__dirname, "..", "functions", "api", "adapters");

/** Argumentos balanceados de la llamada que abre en `abre` (índice del «(»). */
function argumentosBalanceados(fuente: string, abre: number): string {
  let profundidad = 0;
  for (let i = abre; i < fuente.length; i += 1) {
    const caracter = fuente[i];
    if (caracter === "(") profundidad += 1;
    else if (caracter === ")") {
      profundidad -= 1;
      if (profundidad === 0) return fuente.slice(abre + 1, i);
    }
  }
  return fuente.slice(abre + 1);
}

/** Identificadores del texto (nombres de variable y literales sin comillas). */
function tokensDe(texto: string): string[] {
  return texto.match(/[A-Za-z_$ÁÉÍÓÚÜÑáéíóúüñ][\w$ÁÉÍÓÚÜÑáéíóúüñ]*/g) ?? [];
}

/** ¿El texto nombra el `DETALLE` o una variable que salió de él? */
function nombraElDetalle(texto: string, nombres: Set<string>): boolean {
  return tokensDe(texto).some((token) => token === "DETALLE" || nombres.has(token));
}

/** ¿El texto usa alguna de las variables que salieron del `DETALLE`? */
function usaVariableConDetalle(texto: string, nombres: Set<string>): boolean {
  return tokensDe(texto).some((token) => nombres.has(token));
}

/**
 * Escrituras manuales de la celda del `DETALLE` en un adaptador: cada
 * `updateRangeValues(...)` cuyos argumentos nombran el `DETALLE` o una variable
 * que se resolvió a partir de él (p. ej. la letra de su columna, sacada de
 * `columns.get("DETALLE")`).
 *
 * Solo cuenta como origen una declaración que resuelve una columna por el
 * nombre `"DETALLE"`; una cabecera declarada (un array que casualmente lo
 * nombra) no ensucia el resultado.
 */
function escriturasManualesDeDetalle(fuente: string): string[] {
  const nombres = new Set<string>();
  const declaraciones = [
    ...fuente.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([^;]*);/g),
  ].map((asignacion) => ({ nombre: asignacion[1], valor: asignacion[2] }));
  let cambio = true;
  while (cambio) {
    cambio = false;
    for (const { nombre, valor } of declaraciones) {
      if (nombres.has(nombre)) continue;
      const semilla = valor.includes('"DETALLE"') && !/^\s*\[/.test(valor);
      if (semilla || usaVariableConDetalle(valor, nombres)) {
        nombres.add(nombre);
        cambio = true;
      }
    }
  }

  const hallazgos: string[] = [];
  let desde = 0;
  for (;;) {
    const inicio = fuente.indexOf("updateRangeValues(", desde);
    if (inicio < 0) break;
    const abre = inicio + "updateRangeValues".length;
    const argumentos = argumentosBalanceados(fuente, abre);
    desde = abre + 1;
    if (nombraElDetalle(argumentos, nombres)) {
      hallazgos.push(argumentos.replace(/\s+/g, " ").trim().slice(0, 120));
    }
  }
  return hallazgos;
}

describe("guarda: el DETALLE no se escribe con un updateRangeValues a mano", () => {
  it("el detector reconoce las dos formas (literal y letra resuelta del DETALLE)", () => {
    const literal = `
      const columna = header.indexOf("DETALLE") + 1;
      await updateRangeValues({ fetchFn, accessToken, sheetId, range: \`'\${a1Tab(tab)}'!\${toColLetters(columna)}\${fila}\`, values: [[detalle]] });
    `;
    const porLetra = `
      const detailColumn = toColLetters(columns.get("DETALLE")! + 1);
      await updateRangeValues({ fetchFn, accessToken, sheetId, range: \`'\${tab}'!\${detailColumn}\${fila}\`, values: [[texto]] });
    `;
    expect(escriturasManualesDeDetalle(literal)).toHaveLength(1);
    expect(escriturasManualesDeDetalle(porLetra)).toHaveLength(1);
    // Un `updateRangeValues` que no toca el DETALLE no es un hallazgo.
    expect(
      escriturasManualesDeDetalle(
        `await updateRangeValues({ fetchFn, accessToken, sheetId, range: "A1:C1", values: [[a, b, c]] });`,
      ),
    ).toHaveLength(0);
  });

  it("ningún adaptador escribe el DETALLE por su cuenta", () => {
    const ficheros = readdirSync(DIR_ADAPTADORES)
      .filter((fichero) => fichero.endsWith(".ts") && fichero !== "sheets.ts")
      .sort();
    expect(ficheros.length).toBeGreaterThan(0);
    for (const fichero of ficheros) {
      const fuente = readFileSync(join(DIR_ADAPTADORES, fichero), "utf8");
      expect(escriturasManualesDeDetalle(fuente), `${fichero}: escribe el DETALLE a mano`).toEqual([]);
    }
  });
});

/* -------------------------------------------------------------------------- *
 * T2 · Las cinco clínicas dejan la nota por el mismo camino.
 *
 * El doble sirve la API de Sheets en memoria: grid, metadatos de gid, `values`
 * (GET/PUT/append) y `batchUpdate` (notas). Ninguna prueba toca una hoja real.
 * ------------------------------------------------------------------------ */

const LEADS_34 = [
  "FECHA", "NOMBRE", "TELEFONO", "EMAIL", "ORIGEN", "CAMPAÑA", "DETALLE", "ENVIO WHATSAPP",
  "MOTIVO DE CONSULTA", "INTENTO DE CONTACTO #1", "INTENTO DE CONTACTO #2", "INTENTO DE CONTACTO #3",
  "INTENTO DE CONTACTO #4", "FECHA CITA", "¿AGENDADO?", "RECORDATORIO 24H", "¿ACUDIÓ?", "¿COMPRÓ?",
  "¿COMPRÓ MÁS?", "FORMA DE PAGO", "OBSERVACIONES", "PRESUPUESTO (€)", "ACEPTADO (€)",
  "FACTURACIÓN (€)", "ESTADO", "ANOTACIONES", "", "ID", "SLUG", "UTM_SOURCE", "UTM_MEDIUM",
  "UTM_CAMPAIGN", "UTM_CONTENT", "UTM_TERM",
];

interface TablaFalsa {
  header: string[];
  rows: string[][];
  gid: number;
}

interface NotaFalsa {
  sheetId: number;
  fila: number;
  columna: number;
  texto: string;
}

function letraAColumna(letras: string): number {
  let n = 0;
  for (const letra of letras.toUpperCase()) n = n * 26 + letra.charCodeAt(0) - 64;
  return n - 1;
}

/**
 * Hoja en memoria con lo justo: la lectura del grid, el gid de la pestaña, las
 * escrituras de `values` y el `batchUpdate` de las notas (que se registran).
 */
function hojaFalsa(tabla: TablaFalsa) {
  const notas: NotaFalsa[] = [];

  const escribir = (fila: number, columna: number, valores: string[]) => {
    while (tabla.rows.length < fila - 1) tabla.rows.push([]);
    const celdas = tabla.rows[fila - 2];
    while (celdas.length < columna + valores.length) celdas.push("");
    valores.forEach((valor, i) => {
      celdas[columna + i] = valor;
    });
  };

  const fetchFn: FetchLike = async (url, init) => {
    if (url === "https://oauth2.googleapis.com/token") {
      return Response.json({ access_token: "tok-test", expires_in: 3600 });
    }
    const metodo = init?.method ?? "GET";
    const decodificada = decodeURIComponent(url);

    if (decodificada.includes("includeGridData")) {
      const rango = /[?&]ranges=([^&]+)/.exec(decodificada)?.[1] ?? "";
      const tab = decodeURIComponent(rango.split("!")[0]).replace(/^'|'$/g, "");
      const rowData = [tabla.header, ...tabla.rows].map((celdas) => ({
        values: celdas.map((celda) => (celda ? { userEnteredValue: { stringValue: celda } } : {})),
      }));
      return Response.json({ sheets: [{ properties: { title: tab }, data: [{ rowData }] }] });
    }

    if (decodificada.endsWith(":batchUpdate")) {
      const body = JSON.parse(String(init?.body)) as {
        requests: Array<{ updateCells?: { range?: Record<string, number>; rows?: Array<{ values?: Array<{ note?: string }> }> } }>;
      };
      for (const peticion of body.requests) {
        const rango = peticion.updateCells?.range;
        const nota = peticion.updateCells?.rows?.[0]?.values?.[0]?.note;
        if (!rango || typeof nota !== "string") continue;
        notas.push({
          sheetId: Number(rango.sheetId),
          fila: Number(rango.startRowIndex) + 1,
          columna: Number(rango.startColumnIndex),
          texto: nota,
        });
      }
      return Response.json({ spreadsheetId: "falsa", replies: [] });
    }

    if (decodificada.includes("fields=")) {
      return Response.json({
        sheets: [{ properties: { title: "LEADS", sheetId: tabla.gid } }],
      });
    }

    const trasValores = decodificada.slice(decodificada.indexOf("/values/") + "/values/".length);
    const opcional = /[?&]valueInputOption=([A-Z_]+)/.exec(decodificada)?.[1];

    if (trasValores.includes(":append")) {
      const body = JSON.parse(String(init?.body)) as { values: string[][] };
      tabla.rows.push(body.values[0] ?? []);
      return Response.json({ updates: { updatedRange: "LEADS!A1" } });
    }

    const rango = decodeURIComponent(trasValores.split("?")[0] ?? "");
    const a1 = rango.split("!")[1] ?? "";

    if (metodo === "PUT") {
      const body = JSON.parse(String(init?.body)) as { values: string[][] };
      const bloque = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(a1);
      if (!bloque) return new Response("bad range", { status: 400 });
      body.values.forEach((valores, offset) => {
        escribir(Number(bloque[2]) + offset, letraAColumna(bloque[1]), valores);
      });
      return Response.json({});
    }

    const columna = /^([A-Z]+):\1$/.exec(a1)?.[1];
    if (columna) {
      const indice = letraAColumna(columna);
      return Response.json({
        values: [[tabla.header[indice] ?? ""], ...tabla.rows.map((celdas) => [celdas[indice] ?? ""])],
      });
    }
    expect(opcional === undefined || opcional === "RAW" || opcional === "USER_ENTERED").toBe(true);
    return Response.json({ values: [tabla.header] });
  };
  return { fetchFn, notas };
}

async function claveDeServicio(): Promise<string> {
  const par = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const der = await crypto.subtle.exportKey("pkcs8", par.privateKey);
  const pem = `-----BEGIN PRIVATE KEY-----\n${Buffer.from(der).toString("base64").match(/.{1,64}/g)!.join("\n")}\n-----END PRIVATE KEY-----\n`;
  return JSON.stringify({ client_email: "test@proj.iam.gserviceaccount.com", private_key: pem });
}

let clave = "";
async function env(): Promise<Env> {
  if (!clave) clave = await claveDeServicio();
  return { GOOGLE_SA_JSON: clave };
}

/** El `DETALLE` que quedó en la fila y la nota que se registró para su celda. */
function detalleYNota(tabla: TablaFalsa, notas: NotaFalsa[], fila: number) {
  const columna = tabla.header.indexOf("DETALLE");
  const detalle = (tabla.rows[fila - 2]?.[columna] ?? "").split(" · ").join("\n");
  const nota = notas.find((n) => n.fila === fila && n.columna === columna)?.texto;
  return { detalle, nota };
}

const LEAD_BASE = {
  nombre: "Ana Pérez",
  telefono: "+34600111222",
  email: "ana@example.com",
  consent: true,
} satisfies Partial<LeadRow>;

describe("la nota del paso 2 de cada clínica", () => {
  it("Bárbara Lizaur: el cuestionario de Navidad deja la nota del DETALLE", async () => {
    const tabla: TablaFalsa = { header: LEADS_34, rows: [], gid: 501 };
    tabla.rows.push([""].concat(Array(33).fill("")));
    tabla.rows[0][tabla.header.indexOf("ID")] = "bl-0000000000000001";
    const { fetchFn, notas } = hojaFalsa(tabla);
    setBarbaraLizaurFetch(fetchFn);

    await barbaraLizaurAdapter.persistLead(
      {
        ...LEAD_BASE,
        clinic: "barbara-lizaur",
        slug: "navidad",
        step: 2,
        lead_id: "bl-0000000000000001",
        forma_pago: "pago-unico",
      } as LeadRow,
      await env(),
    );
    setBarbaraLizaurFetch(undefined);

    const { detalle, nota } = detalleYNota(tabla, notas, 2);
    expect(detalle).toContain("Forma de pago: Pago único");
    expect(nota).toContain("Forma de pago: Pago único");
    expect(nota).toBe(detalle);
  });

  it("Trinidad Fonollá: el cuestionario deja la nota del DETALLE", async () => {
    const tabla: TablaFalsa = { header: LEADS_34, rows: [], gid: 502 };
    tabla.rows.push([""].concat(Array(33).fill("")));
    tabla.rows[0][tabla.header.indexOf("ID")] = "tf-0000000000000001";
    const { fetchFn, notas } = hojaFalsa(tabla);
    setTrinidadFonollaFetch(fetchFn);

    await trinidadFonollaAdapter.persistLead(
      {
        ...LEAD_BASE,
        clinic: "trinidad-fonolla",
        slug: "vuelta-cole",
        step: 2,
        lead_id: "tf-0000000000000001",
        situacion: encodeTrinidadAnswers({
          teeth: "si",
          breathing: "si",
          habits: ["unas"],
          signals: ["torcidos"],
        }),
      } as LeadRow,
      await env(),
    );
    setTrinidadFonollaFetch(undefined);

    const { detalle, nota } = detalleYNota(tabla, notas, 2);
    expect(detalle).toContain("Dientes movidos: Sí");
    expect(nota).toBe(detalle);
  });

  it("GOI: el alta deja la nota del DETALLE en su fila", async () => {
    const tabla: TablaFalsa = { header: LEADS_34, rows: [], gid: 503 };
    const { fetchFn, notas } = hojaFalsa(tabla);
    setGoiFetch(fetchFn);

    await goiAdapter.persistLead(
      { ...LEAD_BASE, clinic: "goi", slug: "estetica", horario: "tarde" } as LeadRow,
      await env(),
    );
    setGoiFetch(undefined);

    const { detalle, nota } = detalleYNota(tabla, notas, 2);
    expect(detalle).toBe("Horario: Tarde");
    expect(nota).toBe("Horario: Tarde");
  });

  it("Laheradental: el paso 2 de /impl deja la nota del DETALLE", async () => {
    const tabla: TablaFalsa = { header: LEADS_34, rows: [], gid: 504 };
    tabla.rows.push([""].concat(Array(33).fill("")));
    const leadId = `ld-q-${crypto.randomUUID()}`;
    tabla.rows[0][tabla.header.indexOf("ID")] = leadId;
    const { fetchFn, notas } = hojaFalsa(tabla);
    setLaheraDentalFetch(fetchFn);

    await laheraDentalAdapter.persistLead(
      {
        ...LEAD_BASE,
        clinic: "lahera-dental",
        slug: "impl",
        step: 2,
        lead_id: leadId,
        forma_pago: "pago-unico",
      } as LeadRow,
      await env(),
    );
    setLaheraDentalFetch(undefined);

    const { detalle, nota } = detalleYNota(tabla, notas, 2);
    expect(detalle).toContain("Forma de pago: Pago único");
    expect(nota).toBe(detalle);
  });

  it("KP Dental: la financiación del paso 2 deja la nota del DETALLE", async () => {
    const tabla: TablaFalsa = { header: LEADS_34, rows: [], gid: 505 };
    tabla.rows.push([""].concat(Array(33).fill("")));
    tabla.rows[0][tabla.header.indexOf("ID")] = "kp-000000000001";
    const { fetchFn, notas } = hojaFalsa(tabla);
    setKpDentalFetch(fetchFn);

    await kpDentalAdapter.persistLead(
      {
        ...LEAD_BASE,
        clinic: "kp-dental",
        slug: "av-asturias",
        step: 2,
        lead_id: "kp-000000000001",
        forma_pago: "pago-unico",
      } as LeadRow,
      await env(),
    );
    setKpDentalFetch(undefined);

    const { detalle, nota } = detalleYNota(tabla, notas, 2);
    expect(detalle).toContain("Forma de pago: Pago único");
    expect(nota).toBe(detalle);
  });
});
