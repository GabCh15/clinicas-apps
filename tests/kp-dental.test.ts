/**
 * Alta de KP Dental: home, privacidad y rutas propias sin heredar landings.
 * Datos verificados en la política de privacidad de kpdental.es y en el píxel
 * y la hoja que entregó la clínica.
 *
 * Además, la escritura en la ÚNICA `LEADS` del estándar: `DETALLE` con la sede
 * delante, `FECHA` real en hora de Madrid, el teléfono como texto y el paso 2 de
 * financiación completando SU fila por `ID` (el teléfono sólo de respaldo).
 */
import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getClinicConfig, isSlugAllowed, rootPageCopyFor } from "../src/config/clinic";
import { PRIVACY_CONTROLLERS } from "../src/lib/privacy";
import {
  KP_SHEET_TAB_LEADS,
  kpDentalAdapter,
  kpLeadDetail,
  kpLeadsCells,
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
    expect(isSlugAllowed("goi", "estetica")).toBe(true);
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
 * La `LEADS` de 34 columnas del estándar, tal como la mide `docs/hojas-estandar.md`.
 * ------------------------------------------------------------------------ */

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

const COL = {
  fecha: 0,
  nombre: 1,
  telefono: 2,
  email: 3,
  origen: 4,
  campana: 5,
  detalle: 6,
  formaPago: 19,
  id: 27,
  slug: 28,
};

interface TablaFalsa {
  header: string[];
  filas: string[][];
}

interface Llamada {
  tipo: "grid" | "valores" | "otra";
  tab?: string;
  range?: string;
  body?: any;
}

/**
 * Sirve `LEADS` como lo haría Google: la lectura por `includeGridData` con la
 * fila 1 viva, y la escritura por `values` (PUT con rango explícito) que aplica
 * el valor en su celda. Cualquier otra cosa (token) responde 200.
 */
function hojaFalsa(tabla: TablaFalsa) {
  const llamadas: Llamada[] = [];

  const escribir = (fila: number, columna: number, valores: string[]) => {
    while (tabla.filas.length < fila - 1) tabla.filas.push([]);
    const celdas = tabla.filas[fila - 2];
    while (celdas.length < columna + valores.length) celdas.push("");
    valores.forEach((valor, i) => {
      celdas[columna + i] = valor;
    });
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
      if (tab !== KP_SHEET_TAB_LEADS) return new Response("not found", { status: 404 });
      const rowData = [
        { values: tabla.header.map((nombre) => (nombre ? { userEnteredValue: { stringValue: nombre } } : {})) },
        ...tabla.filas.map((celdas) => ({
          values: tabla.header.map((_, i) =>
            celdas[i] ? { userEnteredValue: { stringValue: celdas[i] } } : {},
          ),
        })),
      ];
      return Response.json({ sheets: [{ properties: { title: tab }, data: [{ rowData }] }] });
    }
    if (metodo === "PUT") {
      const body = JSON.parse(String(init?.body));
      llamadas.push({ tipo: "valores", range: descodificada.split("/values/")[1]?.split("?")[0], body });
      const m = /^'?(.+?)'?!([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(
        decodeURIComponent(descodificada.split("/values/")[1]?.split("?")[0] ?? ""),
      );
      if (!m) return new Response("bad range", { status: 400 });
      if (m[1] !== KP_SHEET_TAB_LEADS) return new Response("not found", { status: 404 });
      escribir(Number(m[3]), letraAColumna(m[2]), body.values[0].map((v: unknown) => String(v ?? "")));
      return Response.json({});
    }
    llamadas.push({ tipo: "otra" });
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

afterEach(() => {
  resetKpDentalFetch();
});

/* -------------------------------------------------------------------------- *
 * La fila nueva: sede en DETALLE, fecha real y teléfono como texto.
 * ------------------------------------------------------------------------ */

describe("S2 · la fila nueva de LEADS", () => {
  it("DETALLE empieza por la sede de la landing", () => {
    expect(kpLeadDetail(altaPaso1())).toBe("Sede: Av. Asturias");
    expect(kpLeadDetail(altaPaso1({ slug: "moratalaz" }))).toBe("Sede: Moratalaz");
  });

  it("DETALLE sigue con los `clave: valor` del formulario, con ` · ` de separador", () => {
    const detalle = kpLeadDetail(
      altaPaso1({ slug: "moratalaz", situacion: "Le falta una muela", forma_pago: "mensualidades" }),
    );
    expect(detalle).toBe(
      "Sede: Moratalaz · Situación: Le falta una muela · Forma de pago: Mensualidades",
    );
  });

  it("la fila escribe las columnas del estándar por NOMBRE, y sólo esas", () => {
    const cells = kpLeadsCells(altaPaso1(), "2026-11-06T10:20:30.400Z");
    expect(Object.keys(cells).sort()).toEqual(
      [
        "FECHA",
        "NOMBRE",
        "TELEFONO",
        "EMAIL",
        "ORIGEN",
        "CAMPAÑA",
        "DETALLE",
        "ID",
        "SLUG",
        "UTM_SOURCE",
        "UTM_MEDIUM",
        "UTM_CAMPAIGN",
        "UTM_CONTENT",
        "UTM_TERM",
      ].sort(),
    );
    // Las columnas de la clínica no se nombran: no escribirlas las deja intactas.
    expect(cells).not.toHaveProperty("ESTADO");
    expect(cells).not.toHaveProperty("ENVIO WHATSAPP");
    expect(cells).not.toHaveProperty("FORMA DE PAGO");
  });

  it("FECHA es real `dd/mm/yyyy hh:mm` en hora de Madrid y el teléfono va como texto", () => {
    const cells = kpLeadsCells(altaPaso1(), "2026-11-06T10:20:30.400Z");
    expect(cells.FECHA).toBe("06/11/2026 11:20");
    // El apóstrofo es la marca de texto de USER_ENTERED: la hoja no lo guarda.
    expect(cells.TELEFONO).toBe("'600820246");
    expect(cells.ORIGEN).toBe("Implantes");
  });

  it("el alta deja la fila en LEADS con la sede, la fecha y el teléfono en su columna", async () => {
    const tabla: TablaFalsa = { header: [...LEADS_HEADER], filas: [] };
    const sa = await claveDeServicio();
    const { llamadas } = hojaFalsa(tabla);

    await kpDentalAdapter.persistLead(altaPaso1(), envKp(sa));

    expect(celda(tabla, 2, COL.detalle)).toBe("Sede: Av. Asturias");
    expect(celda(tabla, 2, COL.nombre)).toBe("SMOKE QA");
    expect(celda(tabla, 2, COL.telefono)).toBe("'600820246");
    expect(celda(tabla, 2, COL.fecha)).toMatch(/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);
    expect(celda(tabla, 2, COL.slug)).toBe("av-asturias");
    expect(celda(tabla, 2, COL.origen)).toBe("Implantes");
    expect(celda(tabla, 2, COL.id).startsWith("kp-")).toBe(true);
    // Una lectura y una escritura: el presupuesto no crece.
    expect(llamadas.filter((l) => l.tipo === "grid")).toHaveLength(1);
    expect(llamadas.filter((l) => l.tipo === "valores")).toHaveLength(1);
    // La escritura es anclada en A y cubre el ancho de la fila.
    expect(llamadas.find((l) => l.tipo === "valores")?.range).toBe(`'${KP_SHEET_TAB_LEADS}'!A2:AH2`);
  });
});

/* -------------------------------------------------------------------------- *
 * El paso 2 completa SU fila por `ID`; el teléfono es el respaldo.
 * ------------------------------------------------------------------------ */

describe("S6 · el paso 2 completa SU fila (por id) y no la de nadie más", () => {
  it("localiza la fila por lead_id aunque la fila no tenga teléfono", async () => {
    const tabla: TablaFalsa = {
      header: [...LEADS_HEADER],
      // La fila 47 de la hoja real: NOMBRE y EMAIL escritos y TELEFONO vacío.
      filas: [fila("06/12/2026 04:30", "", "SMOKE QA", "", "smoke@example.com", "", "", "", "", "", "", "kp-abc123")],
    };
    const sa = await claveDeServicio();
    const { llamadas } = hojaFalsa(tabla);

    const resultado = await kpDentalAdapter.persistLead(altaPaso2({ lead_id: "kp-abc123" }), envKp(sa));

    expect(resultado?.id).toBe("kp-abc123");
    expect(celda(tabla, 2, COL.detalle)).toContain("Forma de pago: Pago único");
    expect(llamadas.filter((l) => l.tipo === "valores")).toHaveLength(1);
  });

  it("con id, un id que no está en la hoja NO completa otra fila por teléfono", async () => {
    const tabla: TablaFalsa = {
      header: [...LEADS_HEADER],
      // Hay una fila con ese MISMO móvil, pero es de otro alta (otro id).
      filas: [fila("06/12/2026 04:30", "Otra persona", "600820246", "otra@example.com", "", "", "", "", "", "", "", "kp-otro")],
    };
    const sa = await claveDeServicio();
    const { llamadas } = hojaFalsa(tabla);

    await expect(
      kpDentalAdapter.persistLead(altaPaso2({ lead_id: "kp-abc123" }), envKp(sa)),
    ).rejects.toThrow("lead_not_found");
    expect(llamadas.filter((l) => l.tipo === "valores")).toHaveLength(0);
    expect(celda(tabla, 2, COL.detalle)).toBe("");
  });

  it("sin id, el teléfono sigue siendo el respaldo", async () => {
    const tabla: TablaFalsa = {
      header: [...LEADS_HEADER],
      filas: [fila("06/12/2026 04:30", "SMOKE QA", "600820246", "smoke@example.com", "", "", "", "", "", "", "", "kp-abc123")],
    };
    const sa = await claveDeServicio();
    hojaFalsa(tabla);

    await kpDentalAdapter.persistLead(altaPaso2(), envKp(sa));

    expect(celda(tabla, 2, COL.detalle)).toContain("Forma de pago: Pago único");
  });

  it("en una pestaña sin columna ID el teléfono sigue siendo la única llave", async () => {
    const sinId = LEADS_HEADER.filter((nombre) => nombre !== "ID");
    const tabla: TablaFalsa = {
      header: [...sinId],
      filas: [["06/12/2026 04:30", "SMOKE QA", "600820246", "smoke@example.com"]],
    };
    const sa = await claveDeServicio();
    hojaFalsa(tabla);

    await kpDentalAdapter.persistLead(altaPaso2({ lead_id: "kp-abc123" }), envKp(sa));

    expect(tabla.filas[0][6]).toContain("Forma de pago: Pago único");
  });

  it("completa SÓLO la celda de DETALLE de su fila, y en RAW", async () => {
    const tabla: TablaFalsa = {
      header: [...LEADS_HEADER],
      filas: [
        fila("06/12/2026 04:30", "Otra persona", "600111111", "otra@example.com", "", "", "", "", "", "", "", "kp-otro"),
        fila("06/12/2026 04:31", "SMOKE QA", "600820246", "smoke@example.com", "", "", "", "", "", "", "", "kp-abc123"),
      ],
    };
    const sa = await claveDeServicio();
    const { llamadas } = hojaFalsa(tabla);

    await kpDentalAdapter.persistLead(
      altaPaso2({ lead_id: "kp-abc123", situacion: "Le falta una muela" }),
      envKp(sa),
    );

    const escritura = llamadas.find((l) => l.tipo === "valores");
    expect(escritura?.range).toBe(`'${KP_SHEET_TAB_LEADS}'!G3:G3`);
    // La fila de otro paciente no se toca.
    expect(celda(tabla, 2, COL.detalle)).toBe("");
    expect(celda(tabla, 3, COL.detalle)).toContain("Sede: Av. Asturias");
    expect(celda(tabla, 3, COL.detalle)).toContain("Forma de pago: Pago único");
  });

  it("PRESERVE: el paso 2 conserva el motivo que escribió el paso 1", async () => {
    const tabla: TablaFalsa = {
      header: [...LEADS_HEADER],
      filas: [
        fila("06/12/2026 04:30", "SMOKE QA", "600820246", "smoke@example.com", "", "", "", "", "", "", "", "kp-abc123"),
      ],
    };
    tabla.filas[0][COL.detalle] = "Sede: Av. Asturias · Situación: Le falta una muela";
    const sa = await claveDeServicio();
    hojaFalsa(tabla);

    await kpDentalAdapter.persistLead(altaPaso2({ lead_id: "kp-abc123" }), envKp(sa));

    expect(celda(tabla, 2, COL.detalle)).toBe(
      "Sede: Av. Asturias · Forma de pago: Pago único · Situación: Le falta una muela",
    );
  });

  /**
   * El formulario manda la respuesta cerrada de financiación en su campo Y
   * dentro del texto de `situación` (`… · Forma de pago: Pago único`), así que
   * `DETALLE` acababa con la etiqueta dos veces: «Sede: Moratalaz · Forma de
   * pago: Pago único · Forma de pago: Pago único» (fila real de la hoja).
   * Cada etiqueta se escribe UNA vez; manda el campo, no el texto libre.
   */
  it.each([
    [
      "paso 2 de FormLeadKp",
      "Disponibilidad: Puede invertir ahora · Forma de pago: Pago único",
      "Sede: Moratalaz · Forma de pago: Pago único · Situación: Disponibilidad: Puede invertir ahora",
    ],
    [
      "paso 2 de FinanciacionKp",
      "Objetivo: Recuperar sus dientes · Disponibilidad: Puede invertir ahora · Forma de pago: Pago único",
      "Sede: Moratalaz · Forma de pago: Pago único · Situación: Objetivo: Recuperar sus dientes · Disponibilidad: Puede invertir ahora",
    ],
  ])("%s: la forma de pago se escribe una sola vez en DETALLE", async (_nombre, situacion, esperado) => {
    const tabla: TablaFalsa = {
      header: [...LEADS_HEADER],
      filas: [
        fila("07/12/2026 11:53", "Mohammed talbi", "0034633516049", "", "Implantes", "", "", "", "", "", "", "kp-cef793e300ebb20b"),
      ],
    };
    tabla.filas[0][COL.slug] = "moratalaz";
    // Lo que dejó escrito el paso 1: su `situación` ya trae el `Forma de pago`.
    tabla.filas[0][COL.detalle] = `Sede: Moratalaz · Situación: ${situacion}`;
    const sa = await claveDeServicio();
    hojaFalsa(tabla);

    await kpDentalAdapter.persistLead(
      altaPaso2({ lead_id: "kp-cef793e300ebb20b", slug: "moratalaz", situacion }),
      envKp(sa),
    );

    const escrito = celda(tabla, 2, COL.detalle);
    expect(escrito.match(/Forma de pago/g) ?? []).toHaveLength(1);
    expect(escrito).toBe(esperado);
  });

  it("PRESERVE: lo que la clínica escribió a mano en DETALLE no se deduplica", async () => {
    // Dos renglones con la MISMA etiqueta y valores distintos son de la clínica,
    // no del formulario: el paso 2 no elige por ella.
    const tabla: TablaFalsa = {
      header: [...LEADS_HEADER],
      filas: [
        fila("07/12/2026 04:30", "SMOKE QA", "600820246", "smoke@example.com", "", "", "", "", "", "", "", "kp-abc123"),
      ],
    };
    tabla.filas[0][COL.detalle] =
      "Sede: Av. Asturias · Método de pago: Paga una parte · Método de pago: El resto a 12 meses";
    const sa = await claveDeServicio();
    hojaFalsa(tabla);

    await kpDentalAdapter.persistLead(altaPaso2({ lead_id: "kp-abc123" }), envKp(sa));

    expect(celda(tabla, 2, COL.detalle)).toBe(
      "Sede: Av. Asturias · Forma de pago: Pago único · Método de pago: Paga una parte · Método de pago: El resto a 12 meses",
    );
  });
});

/** Una fila de `LEADS` con los campos que la prueba necesita, en su columna. */
function fila(
  fecha: string,
  nombre: string,
  telefono: string,
  email: string,
  origen: string,
  campana: string,
  detalle: string,
  enlaceWhatsapp: string,
  motivo: string,
  observaciones: string,
  estado: string,
  id: string,
): string[] {
  const row = LEADS_HEADER.map(() => "");
  row[COL.fecha] = fecha;
  row[COL.nombre] = nombre;
  row[COL.telefono] = telefono;
  row[COL.email] = email;
  row[COL.origen] = origen;
  row[COL.campana] = campana;
  row[COL.detalle] = detalle;
  row[7] = enlaceWhatsapp;
  row[8] = motivo;
  row[20] = observaciones;
  row[24] = estado;
  row[COL.id] = id;
  return row;
}

describe("S6 · el cuerpo del alta lleva el id de la fila del paso 1", () => {
  it("el paso 1 devuelve el id con el que el paso 2 completará SU fila", async () => {
    const tabla: TablaFalsa = { header: [...LEADS_HEADER], filas: [] };
    const sa = await claveDeServicio();
    hojaFalsa(tabla);

    const resultado = await kpDentalAdapter.persistLead(altaPaso1(), envKp(sa));

    expect(typeof resultado?.id).toBe("string");
    expect(resultado?.id).toBe("kp-" + (resultado?.id ?? "").slice(3));
    // Y es el id que quedó escrito en su columna: el paso 2 lo encontrará.
    expect(celda(tabla, 2, COL.id)).toBe(resultado?.id);
  });
});
