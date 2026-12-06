/**
 * Alta de KP Dental: home, privacidad y rutas propias sin heredar landings.
 * Datos verificados en la política de privacidad de kpdental.es y en el píxel
 * y la hoja que entregó la clínica.
 *
 * Además, el paso 2 de las sedes: qué fila completa y con qué clave la
 * localiza (S6) y el móvil que el paso 1 escribe siempre (S7).
 */
import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getClinicConfig, isSlugAllowed, rootPageCopyFor } from "../src/config/clinic";
import { PRIVACY_CONTROLLERS } from "../src/lib/privacy";
import {
  KP_SHEET_TAB_AVASTURIAS,
  KP_SHEET_TAB_MORATALAZ,
  kpDentalAdapter,
  kpIngestaTab,
  resetKpDentalFetch,
  setKpDentalFetch,
} from "../functions/api/adapters/kp-dental";
import type { FetchLike } from "../functions/api/adapters/sheets";
import type { Env, LeadRow } from "../functions/api/adapters/base";

const repo = join(__dirname, "..");
const read = (p: string) => readFileSync(join(repo, p), "utf8");

describe("KP Dental", () => {
  it("declara el píxel que entregó la clínica", () => {
    expect(getClinicConfig("kp-dental").pixelId).toBe("1691749648376135");
  });

  it("no hereda las landings de otras clínicas", () => {
    for (const slug of ["implantes", "estetica", "alineadores", "carmona", "vuelta-cole"]) {
      expect(isSlugAllowed("kp-dental", slug)).toBe(false);
    }
    expect(isSlugAllowed("kp-dental", "moratalaz")).toBe(true);
    // El corte es sólo de KP: las demás conservan las suyas.
    expect(isSlugAllowed("goi", "implantes")).toBe(false);
    expect(isSlugAllowed("sanchez-arranz", "estetica")).toBe(true);
  });

  it("la home es la ficha neutral con su NAP verificado", () => {
    const home = rootPageCopyFor("kp-dental");
    expect(home.contact.map((line) => line.kind)).toEqual(["address", "email", "phone", "whatsapp"]);
    expect(home.contact.map((line) => line.value)).toEqual([
      "Avenida Asturias, 57, 28029 Madrid (España)",
      "info@kpdental.es",
      "913 86 37 35",
      "+34609528059",
    ]);
    // Sin vocabulario de tratamiento: la home no es una landing.
    const neutral = [home.description, home.intro].join(" ");
    for (const word of ["implante", "ortodoncia", "estética", "tratamiento", "valoración"]) {
      expect(neutral.toLowerCase()).not.toContain(word);
    }
  });

  it("usa una tarjeta de /gracias propia y no la de otra clínica", () => {
    const page = read("src/pages/gracias.astro");
    const generic = /const isGeneric = \[([^\]]+)\]/.exec(page)?.[1] ?? "";
    expect(generic).not.toContain('"kp-dental"');
    expect(page).toContain('const isKpDental = clinic === "kp-dental"');
    expect(page).toContain('data-testid="thanks-kp-dental"');
  });

  it("publica el responsable del tratamiento de su política de privacidad", () => {
    expect(PRIVACY_CONTROLLERS["kp-dental"]).toEqual({
      name: "CLINICA DENTAL KP SL",
      address: "Avenida Asturias, 57, 28029 Madrid (España)",
      email: "info@kpdental.es",
      phone: "913 86 37 35",
    });
  });
});

/* -------------------------------------------------------------------------- *
 * S6/S7 · el paso 2 completa SU fila y el paso 1 escribe el móvil.
 *
 * Hoja en memoria con la forma EXACTA de la pestaña de la sede: cabecera viva
 * (sin `ID` salvo que el caso lo pida), `includeGridData` para la lectura única
 * y los dos `batchUpdate` (valores y celdas) que hace el adaptador.
 * ------------------------------------------------------------------------ */

const SHEET_ID = "1rx9kyOhd6Rv8gg_BVhO3S5zvN95HYpCjwMK6C3nOE4U";
const GID_AVASTURIAS = 1674674262;
const GID_MORATALAZ = 1016204799;

/** Cabecera viva de la pestaña de una sede, con la columna `ID` al final si toca. */
const cabeceraDeSede = (conId = false) => [
  "FECHA ENTRADA",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
  "FORMA DE PAGO",
  "NÓMINA",
  "CUOTA MENSUAL",
  "CONTACTO WHATSAPP",
  ...(conId ? ["ID"] : []),
];

const COL = { fecha: 0, horario: 1, nombre: 2, movil: 3, email: 4, formaPago: 5, ingestaId: 0 };

interface TablaFalsa {
  gid: number;
  cabecera: string[];
  filas: string[][];
}

interface Llamada {
  tipo: "grid" | "valores" | "celdas" | "otra";
  tab?: string;
  body?: any;
}

/**
 * Sirve la hoja pedida como lo haría Google: la lectura por `includeGridData`
 * con una sola pestaña, `values:batchUpdate` para los valores y
 * `spreadsheets:batchUpdate` para las celdas (el móvil va ahí). Todo lo demás
 * (token, ingesta, append) responde 200 para que el alta siga su curso.
 */
function hojaFalsa(tabla: TablaFalsa) {
  const llamadas: Llamada[] = [];

  const escribir = (fila: number, columna: number, valor: string) => {
    while (tabla.filas.length < fila - 1) tabla.filas.push([]);
    const celdas = tabla.filas[fila - 2];
    while (celdas.length <= columna) celdas.push("");
    celdas[columna] = valor;
  };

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
      if (tab !== tabla.cabecera[0] && tab !== KP_SHEET_TAB_AVASTURIAS && tab !== KP_SHEET_TAB_MORATALAZ) {
        // Pestaña desconocida (la ingesta): sin cabecera viva.
        return Response.json({ sheets: [{ properties: { title: tab, sheetId: 1 }, data: [{ rowData: [] }] }] });
      }
      const rowData = [
        { values: tabla.cabecera.map((nombre) => (nombre ? { userEnteredValue: { stringValue: nombre } } : {})) },
        ...tabla.filas.map((celdas) => {
          const values: Array<Record<string, unknown>> = [];
          for (let columna = 0; columna < tabla.cabecera.length; columna += 1) {
            const valor = celdas[columna];
            values.push(valor ? { userEnteredValue: { stringValue: valor } } : {});
          }
          return { values };
        }),
      ];
      return Response.json({ sheets: [{ properties: { title: tab, sheetId: tabla.gid }, data: [{ rowData }] }] });
    }

    if (descodificada.includes("/values:batchUpdate")) {
      const body = JSON.parse(String(init?.body));
      llamadas.push({ tipo: "valores", body });
      for (const entrada of body.data ?? []) {
        const m = /^'?(.+?)'?!([A-Z]+)(\d+)/.exec(entrada.range);
        if (!m) continue;
        escribir(Number(m[3]), letraAColumna(m[2]), String(entrada.values[0][0] ?? ""));
      }
      return Response.json({ spreadsheetId: SHEET_ID, responses: [] });
    }

    if (descodificada.endsWith(":batchUpdate")) {
      const body = JSON.parse(String(init?.body));
      llamadas.push({ tipo: "celdas", body });
      for (const peticion of body.requests ?? []) {
        const celdas = peticion.updateCells;
        if (!celdas) continue;
        const rango = celdas.range ?? {};
        if (rango.sheetId !== tabla.gid) continue;
        const valor = celdas.rows?.[0]?.values?.[0]?.userEnteredValue?.stringValue ?? "";
        escribir(rango.startRowIndex + 1, rango.startColumnIndex, valor);
      }
      return Response.json({ spreadsheetId: SHEET_ID, replies: [] });
    }

    llamadas.push({ tipo: "otra", tab: undefined });
    return Response.json({});
  };

  setKpDentalFetch(fetchFn);
  return { llamadas };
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

const envKp = (sa: string): Env => ({ SHEET_ID_KP_DENTAL: SHEET_ID, GOOGLE_SA_JSON: sa });

/** Alta del paso 1 tal como la manda la landing de Av. de Asturias. */
const altaPaso1 = (extra: Partial<LeadRow> = {}): LeadRow => ({
  clinic: "kp-dental",
  nombre: "SMOKE QA",
  telefono: "600820246",
  email: "smoke@example.com",
  consent: true,
  slug: "av-asturias",
  step: 1,
  utms: {},
  ...extra,
});

/** La financiación del paso 2: completa la fila del paso 1. */
const altaPaso2 = (extra: Partial<LeadRow> = {}): LeadRow => ({
  clinic: "kp-dental",
  nombre: "SMOKE QA",
  telefono: "600820246",
  email: "smoke@example.com",
  consent: true,
  slug: "av-asturias",
  step: 2,
  forma_pago: "pago-unico",
  utms: {},
  ...extra,
});

/** Lo que se ha escrito EN la hoja falsa para una fila y columna. */
const celda = (tabla: TablaFalsa, fila: number, columna: number) => tabla.filas[fila - 2]?.[columna] ?? "";

const escriturasDeValores = (llamadas: Llamada[]) => llamadas.filter((l) => l.tipo === "valores");
const peticionesDeCeldas = (llamadas: Llamada[]) =>
  llamadas.filter((l) => l.tipo === "celdas").flatMap((l) => l.body?.requests ?? []);

/** Petición `updateCells` que escribe el móvil de una fila (o undefined). */
function movilEscrito(llamadas: Llamada[]) {
  return peticionesDeCeldas(llamadas)
    .map((peticion) => peticion.updateCells)
    .find(
      (celdas) =>
        celdas?.range?.startColumnIndex === COL.movil &&
        typeof celdas?.rows?.[0]?.values?.[0]?.userEnteredValue?.stringValue === "string",
    );
}

afterEach(() => {
  resetKpDentalFetch();
});

describe("S6 · el paso 2 completa SU fila (por id) y no la de nadie más", () => {
  it("localiza la fila por lead_id aunque la fila no tenga teléfono", async () => {
    const tabla: TablaFalsa = {
      gid: GID_AVASTURIAS,
      cabecera: cabeceraDeSede(true),
      // La fila 47 de la hoja real: NOMBRE y EMAIL escritos y MÓVIL vacío.
      filas: [["06/12/2026 4:30", "", "SMOKE QA", "", "smoke@example.com"]],
    };
    const sa = await claveDeServicio();
    const { llamadas } = hojaFalsa(tabla);
    tabla.filas[0][9] = "kp-abc123"; // la columna ID que escribió el paso 1

    const resultado = await kpDentalAdapter.persistLead(altaPaso2({ lead_id: "kp-abc123" }), envKp(sa));

    expect(resultado?.id).toBe("kp-abc123");
    expect(celda(tabla, 2, COL.formaPago)).toBe("Pago único");
    expect(escriturasDeValores(llamadas)).toHaveLength(1);
  });

  it("con id, un id que no está en la hoja NO completa otra fila por teléfono", async () => {
    const tabla: TablaFalsa = {
      gid: GID_AVASTURIAS,
      cabecera: cabeceraDeSede(true),
      // Hay una fila con ese MISMO móvil, pero es de otro alta (otro id).
      filas: [["06/12/2026 4:30", "", "Otra persona", "600820246", "otra@example.com", "", "", "", "", "kp-otro"]],
    };
    const sa = await claveDeServicio();
    const { llamadas } = hojaFalsa(tabla);

    await expect(kpDentalAdapter.persistLead(altaPaso2({ lead_id: "kp-abc123" }), envKp(sa))).rejects.toThrow(
      "lead_not_found",
    );
    expect(escriturasDeValores(llamadas)).toHaveLength(0);
    expect(celda(tabla, 2, COL.formaPago)).toBe("");
  });

  it("sin id, el teléfono sigue siendo el respaldo", async () => {
    const tabla: TablaFalsa = {
      gid: GID_AVASTURIAS,
      cabecera: cabeceraDeSede(true),
      filas: [["06/12/2026 4:30", "", "SMOKE QA", "600820246", "smoke@example.com", "", "", "", "", "kp-abc123"]],
    };
    const sa = await claveDeServicio();
    hojaFalsa(tabla);

    await kpDentalAdapter.persistLead(altaPaso2(), envKp(sa));

    expect(celda(tabla, 2, COL.formaPago)).toBe("Pago único");
  });

  it("en una pestaña sin columna ID el teléfono sigue siendo la única llave", async () => {
    // La pestaña de Av. de Asturias no tiene la columna ID (la de Moratalaz sí):
    // ahí el móvil es el respaldo y no se puede exigir el id.
    const tabla: TablaFalsa = {
      gid: GID_AVASTURIAS,
      cabecera: cabeceraDeSede(false),
      filas: [["06/12/2026 4:30", "", "SMOKE QA", "600820246", "smoke@example.com"]],
    };
    const sa = await claveDeServicio();
    hojaFalsa(tabla);

    await kpDentalAdapter.persistLead(altaPaso2({ lead_id: "kp-abc123" }), envKp(sa));

    expect(celda(tabla, 2, COL.formaPago)).toBe("Pago único");
  });
});

describe("S6 · el cuerpo del alta lleva el id de la fila del paso 1", () => {
  it("el paso 1 devuelve el id con el que el paso 2 completará SU fila", async () => {
    const tabla: TablaFalsa = {
      gid: GID_AVASTURIAS,
      cabecera: cabeceraDeSede(false),
      filas: [],
    };
    const sa = await claveDeServicio();
    hojaFalsa(tabla);

    const resultado = await kpDentalAdapter.persistLead(altaPaso1(), envKp(sa));

    expect(typeof resultado?.id).toBe("string");
    expect(resultado?.id).toBe("kp-" + (resultado?.id ?? "").slice(3));
  });

  it("el nombre de la pestaña de la ingesta no se confunde con la de la sede", () => {
    expect(kpIngestaTab()).not.toBe(KP_SHEET_TAB_AVASTURIAS);
    expect(KP_SHEET_TAB_MORATALAZ).not.toBe(KP_SHEET_TAB_AVASTURIAS);
  });
});

describe("S7 · el paso 1 escribe SIEMPRE el móvil", () => {
  it("escribe el móvil aunque la celda del destino tenga un resto", async () => {
    const tabla: TablaFalsa = {
      gid: GID_AVASTURIAS,
      cabecera: cabeceraDeSede(false),
      filas: [
        ["05/12/2026 21:41", "", "Sara Ramos Fermosell", "+34633650395", "sara@example.com"],
        // La fila libre que elige el adaptador (sin NOMBRE) tiene un resto en MÓVIL:
        // es lo único que puede dejar la fila sin teléfono (el resto se ve vacío).
        ["", "", "", "resto-viejo", ""],
      ],
    };
    const sa = await claveDeServicio();
    const { llamadas } = hojaFalsa(tabla);

    await kpDentalAdapter.persistLead(altaPaso1(), envKp(sa));

    const movil = movilEscrito(llamadas);
    expect(movil, "el móvil tiene que ir en la escritura de celdas").toBeTruthy();
    expect(movil.rows[0].values[0].userEnteredValue.stringValue).toBe("600820246");
    expect(celda(tabla, 3, COL.movil)).toBe("600820246");
    expect(celda(tabla, 3, COL.nombre)).toBe("SMOKE QA");
  });

  it("el móvil entra como texto exacto, no como número", async () => {
    const tabla: TablaFalsa = { gid: GID_AVASTURIAS, cabecera: cabeceraDeSede(false), filas: [] };
    const sa = await claveDeServicio();
    const { llamadas } = hojaFalsa(tabla);

    await kpDentalAdapter.persistLead(altaPaso1(), envKp(sa));

    const movil = movilEscrito(llamadas);
    expect(movil.fields).toBe("userEnteredValue");
    expect(movil.range.startRowIndex).toBe(1);
    expect(celda(tabla, 2, COL.movil)).toBe("600820246");
  });
});
