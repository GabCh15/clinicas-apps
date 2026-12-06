import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { generateKeyPairSync } from "node:crypto";
import {
  SANCHEZ_TAB_EDAD_TEMPRANA,
  clearSanchezMock,
  getSanchezMock,
  sanchezArranzAdapter,
} from "../functions/api/adapters/sanchez-arranz";
import {
  barbaraLizaurAdapter,
  resolveBarbaraLizaurLeadId,
} from "../functions/api/adapters/barbara-lizaur";
import { laheraDentalAdapter } from "../functions/api/adapters/lahera-dental";
import { GOI_LEADS_HEADER, goiAdapter, resetGoiFetch, setGoiFetch } from "../functions/api/adapters/goi";
import {
  KP_SHEET_TAB_LEADS,
  kpDentalAdapter,
  resetKpDentalFetch,
  setKpDentalFetch,
} from "../functions/api/adapters/kp-dental";
import type { Env, LeadAdapter, LeadRow } from "../functions/api/adapters/base";
import { clearRateLimit, handleLeadRequest, olvidarReenvios } from "../functions/api/lead";

/**
 * Regla del dueño: «siempre debe ser por id». Toda alta GUARDADA responde con
 * `lead_id` —el de la fila que se escribió— para que el cliente no lo busque en
 * `sessionStorage` ni resuelva el paso 2 por teléfono. El spam y el fallo de
 * persistencia no lo llevan: no hay fila que identificar.
 */

const BASE_PACIENTE = {
  nombre: "Olha Kovalenko",
  telefono: "+34600111222",
  email: "olha@example.com",
  consent: true,
};

beforeEach(() => {
  clearRateLimit();
  olvidarReenvios();
  clearSanchezMock();
});

afterEach(() => {
  resetGoiFetch();
  resetKpDentalFetch();
});

/** SA efímera: el adaptador firma el JWT pero nadie sale a la red. */
async function saJson(): Promise<string> {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  return JSON.stringify({ client_email: "test@test.iam.gserviceaccount.com", private_key: pem });
}

interface CeldaGrid {
  userEnteredValue?: { stringValue?: string };
}

/** Fila de grid de Sheets a partir de valores planos. */
function filaGrid(valores: string[]): { values: CeldaGrid[] } {
  return {
    values: valores.map((valor) => ({ userEnteredValue: valor ? { stringValue: valor } : {} })),
  };
}

/** Sheets falso del paso 2 de KP: la ÚNICA `LEADS` con sus filas vivas. */
function sheetsKpPaso2(header: string[], filas: string[][]) {
  const escrituras: Array<{ range: string; values: string[][] }> = [];
  const fetchFn = (async (url: string, init: RequestInit = {}) => {
    const texto = String(url);
    if (texto === "https://oauth2.googleapis.com/token") {
      return Response.json({ access_token: "tok", expires_in: 3600 });
    }
    const decodificada = decodeURIComponent(texto);
    if (decodificada.includes("includeGridData=true")) {
      return Response.json({
        sheets: [
          {
            properties: { title: KP_SHEET_TAB_LEADS, sheetId: 42 },
            data: [{ rowData: [header, ...filas].map(filaGrid) }],
          },
        ],
      });
    }
    if ((init.method ?? "GET") === "PUT") {
      const range = decodificada.split("/values/")[1]?.split("?")[0] ?? "";
      escrituras.push({ range, values: (JSON.parse(String(init.body)) as { values: string[][] }).values });
      return Response.json({ totalUpdatedCells: 1 });
    }
    throw new Error(`fetch inesperado: ${texto}`);
  }) as unknown as typeof fetch;
  return { fetchFn, escrituras };
}

/** Sheets falso de un alta GOI: cabecera viva, dedup por ID y escritura anclada. */
function sheetsGoi() {
  const filas: string[][] = [];
  let filaEscrita: string[] | undefined;
  const fetchFn = (async (url: string, init: RequestInit = {}) => {
    const texto = String(url);
    if (texto === "https://oauth2.googleapis.com/token") {
      return Response.json({ access_token: "tok", expires_in: 3600 });
    }
    const decodificada = decodeURIComponent(texto);
    // Lectura del grid: cabecera + filas en UNA petición (la usada para calcular
    // la fila donde se ancla la escritura).
    const gridRange = /[?&]ranges=([^&]+)/.exec(decodificada)?.[1];
    if (decodificada.includes("includeGridData") && gridRange) {
      return Response.json({
        sheets: [
          {
            properties: { title: "LEADS" },
            data: [{ rowData: [GOI_LEADS_HEADER, ...filas].map(filaGrid) }],
          },
        ],
      });
    }
    if (decodificada.includes(":append")) {
      const body = JSON.parse(String(init.body)) as { values: string[][] };
      filaEscrita = body.values[0];
      return Response.json({ updates: { updatedRows: 1 } });
    }
    if (init.method === "PUT") {
      const rango = decodificada.slice(decodificada.indexOf("/values/") + "/values/".length).split("?")[0] ?? "";
      const body = JSON.parse(String(init.body)) as { values: string[][] };
      const fila = body.values[0];
      // Fila entera sobre `A{n}` = el alta anclada: es la escritura que se lee.
      if (fila.length > 1 && /^'LEADS'!A\d+/.test(rango)) {
        filaEscrita = fila;
        filas.push(fila);
      }
      return Response.json({});
    }
    if (decodificada.endsWith("!1:1")) return Response.json({ values: [GOI_LEADS_HEADER] });
    // Búsqueda del ID ya escrito: ninguna fila todavía.
    return Response.json({ values: [] });
  }) as unknown as typeof fetch;
  return { fetchFn, filaEscrita: () => filaEscrita };
}

/** Adaptador en memoria: guarda la fila y devuelve el id con el que la escribió. */
function adaptadorEnMemoria(
  escritas: Array<{ row: LeadRow; id: string }>,
  id: string,
): LeadAdapter {
  return {
    async persistLead(row) {
      escritas.push({ row: structuredClone(row), id });
      return { id };
    },
  };
}

/** Espía sobre un adaptador real: deja ver la fila exacta que se escribió. */
function espiar(real: LeadAdapter, escritas: LeadRow[]): LeadAdapter {
  return {
    async persistLead(row, env) {
      escritas.push(structuredClone(row));
      return real.persistLead(row, env);
    },
  };
}

describe("toda alta guardada responde con lead_id", () => {
  it("camino general: la respuesta trae el id de la fila que guardó el adaptador", async () => {
    const escritas: Array<{ row: LeadRow; id: string }> = [];
    const res = await handleLeadRequest(
      { ...BASE_PACIENTE, clinic: "goi", slug: "estetica", horario: "tarde" },
      {} as Env,
      adaptadorEnMemoria(escritas, "goi-fila-42"),
    );

    expect(res.status).toBe(200);
    expect(res.json.lead_id).toEqual(expect.any(String));
    expect(String(res.json.lead_id).length).toBeGreaterThan(0);
    // El mismo id con el que se escribió la fila.
    expect(res.json.lead_id).toBe(escritas[0].id);
    // Ni el destino ni el estado cambian.
    expect(res.json.redirect).toBe("/gracias?lead_ok=1");
  });

  it("KP paso 2: trae el id de la fila que completó aunque la petición no lo mande", async () => {
    const escritas: Array<{ row: LeadRow; id: string }> = [];
    const res = await handleLeadRequest(
      {
        ...BASE_PACIENTE,
        clinic: "kp-dental",
        slug: "moratalaz",
        step: 2,
        forma_pago: "mensualidades",
        nomina: "si",
        cuota_mensual: "150-400",
        situacion: "Objetivo: Recuperar sus dientes · Forma de pago: Pago fraccionado",
      },
      {} as Env,
      adaptadorEnMemoria(escritas, "kp-9f8e7d6c5b4a3210"),
    );

    expect(res.status).toBe(200);
    expect(res.json.lead_id).toBe(escritas[0].id);
    expect(res.json.lead_id).toBe("kp-9f8e7d6c5b4a3210");
    expect(escritas[0].row.step).toBe(2);
    expect(res.json.redirect).toBe("/gracias?lead_ok=1");
  });

  it("Bárbara Navidad paso 2: trae el id de la fila que completó", async () => {
    const escritas: LeadRow[] = [];
    const leadId = "bl-0123456789abcdef";
    const res = await handleLeadRequest(
      {
        ...BASE_PACIENTE,
        clinic: "barbara-lizaur",
        slug: "navidad",
        step: 2,
        lead_id: leadId,
        forma_pago: "mensualidades",
        nomina: "si",
        cuota_mensual: "150-400",
        situacion: "Cuota: 150-400",
      },
      { SHEETS_MOCK: "1" } as unknown as Env,
      espiar(barbaraLizaurAdapter, escritas),
    );

    expect(res.status).toBe(200);
    expect(res.json.lead_id).toEqual(expect.any(String));
    expect(res.json.lead_id).toBe(leadId);
    // Es el id de la fila que el adaptador completó.
    expect(escritas[0] && resolveBarbaraLizaurLeadId(escritas[0])).toBe(res.json.lead_id);
    // Califica para Meta: el destino es el de siempre.
    expect(res.json.redirect).toBe("/gracias?lead_ok=1");
  });

  it("Peques de Sánchez: el id del alta viaja en la respuesta y en el redirect", async () => {
    const res = await handleLeadRequest(
      {
        clinic: "sanchez-arranz",
        slug: "vuelta-cole",
        edad: "6-o-menos",
        nombre: "Lucía Gil",
        telefono: "+34612345678",
        hijo: "Hugo, 5 años",
        consent: true,
      },
      { SHEETS_MOCK: "1" } as unknown as Env,
      sanchezArranzAdapter,
    );

    const fila = getSanchezMock(SANCHEZ_TAB_EDAD_TEMPRANA)[0];
    expect(res.status).toBe(200);
    expect(fila).toBeDefined();
    expect(res.json.lead_id).toBe(fila.lead_id);
    // El mini-form de cumple sigue recibiendo el mismo id por la URL.
    expect(res.json.redirect).toBe(`/gracias-vuelta-peques?id=${fila.lead_id}`);
  });

  it("Lahera paso 2: trae el id de la fila que completó", async () => {
    const leadId = "ld-q-12345678-1234-1234-1234-123456789abc";
    const escritas: LeadRow[] = [];
    const res = await handleLeadRequest(
      {
        clinic: "lahera-dental",
        slug: "impl",
        step: 2,
        lead_id: leadId,
        nombre: "Olha Kovalenko",
        telefono: "+34600111222",
        consent: true,
        situacion: "Quiere recuperar sus dientes · Carlet: Puedo acercarme",
        forma_pago: "pago-unico",
      },
      { SHEETS_MOCK: "1" } as unknown as Env,
      espiar(laheraDentalAdapter, escritas),
    );

    expect(res.status).toBe(200);
    expect(res.json.lead_id).toBe(leadId);
    // Es el id de la fila que el adaptador completó.
    expect(escritas[0]?.lead_id).toBe(res.json.lead_id);
    expect(res.json.redirect).toBe("/gracias?lead_ok=1");
  });

  it("KP paso 2 (adaptador real): devuelve el id de la fila que localizó, sin recalcularlo", async () => {
    // Cabecera del estándar resumida: la app escribe por NOMBRE, así que basta
    // con las columnas que el paso 2 lee y escribe.
    const header = [
      "FECHA",
      "NOMBRE",
      "TELEFONO",
      "EMAIL",
      "ORIGEN",
      "CAMPAÑA",
      "DETALLE",
      "",
      "MOTIVO DE CONSULTA",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "FORMA DE PAGO",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "ID",
    ];
    const filaPrevia = [
      "06/11/2026 11:20",
      "Olha Kovalenko",
      "600111222",
      "olha@example.com",
      "",
      "",
      "Sede: Moratalaz",
    ];
    filaPrevia[27] = "kp-fila-vieja-1";
    const { fetchFn, escrituras } = sheetsKpPaso2(header, [filaPrevia]);
    setKpDentalFetch(fetchFn);

    // Sin `lead_id` en la petición: la fila se localiza por el móvil y la
    // respuesta lleva el ID que ESA fila tiene en la hoja.
    const res = await handleLeadRequest(
      {
        ...BASE_PACIENTE,
        clinic: "kp-dental",
        slug: "moratalaz",
        step: 2,
        forma_pago: "mensualidades",
        nomina: "si",
        cuota_mensual: "150-400",
      },
      { GOOGLE_SA_JSON: await saJson() } as unknown as Env,
      kpDentalAdapter,
    );

    expect(res.status).toBe(200);
    expect(res.json.lead_id).toBe("kp-fila-vieja-1");
    expect(res.json.redirect).toBe("/gracias?lead_ok=1");
    // Sólo se completó `DETALLE` (G): ni el ID ni la identidad se reescriben.
    expect(escrituras.length).toBeGreaterThan(0);
    for (const escritura of escrituras) {
      expect(escritura.range).toMatch(/!G\d+:G\d+$/);
      expect(escritura.values[0][0]).toContain("Forma de pago: Mensualidades");
    }
  });

  it("GOI (adaptador real): el id de la respuesta es el ID escrito en la hoja", async () => {
    const { fetchFn, filaEscrita } = sheetsGoi();
    setGoiFetch(fetchFn);

    const res = await handleLeadRequest(
      { ...BASE_PACIENTE, clinic: "goi", slug: "estetica", horario: "tarde" },
      { GOOGLE_SA_JSON: await saJson() } as unknown as Env,
      goiAdapter,
    );

    const fila = filaEscrita();
    expect(fila).toBeDefined();
    const idEnLaHoja = fila?.[GOI_LEADS_HEADER.indexOf("ID")];
    expect(idEnLaHoja).toMatch(/^goi-[0-9a-f]{16}$/);
    expect(res.json.lead_id).toBe(idEnLaHoja);
    expect(res.json.redirect).toBe("/gracias?lead_ok=1");
  });
});

describe("lo que NO cambia: sin fila no hay id que devolver", () => {
  it("el spam responde 200 sin lead_id (no se guardó nada)", async () => {
    const escritas: Array<{ row: LeadRow; id: string }> = [];
    const res = await handleLeadRequest(
      { ...BASE_PACIENTE, clinic: "goi", slug: "estetica", horario: "tarde", hp: "bot" },
      {} as Env,
      adaptadorEnMemoria(escritas, "goi-fila-42"),
    );

    expect(res).toEqual({ status: 200, json: { ok: true, redirect: "/gracias" } });
    expect(escritas).toHaveLength(0);
  });

  it("un fallo de persistencia responde 200 sin lead_id", async () => {
    const adapter: LeadAdapter = {
      async persistLead() {
        throw new Error("network_down");
      },
    };
    const res = await handleLeadRequest(
      { ...BASE_PACIENTE, clinic: "goi", slug: "estetica", horario: "tarde" },
      {} as Env,
      adapter,
    );

    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, redirect: "/gracias" });
    expect(res.json).not.toHaveProperty("lead_id");
  });
});
