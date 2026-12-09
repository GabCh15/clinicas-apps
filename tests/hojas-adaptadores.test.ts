/**
 * Una sola puerta para la hoja de cada clínica, también en los adaptadores.
 *
 * Cada adaptador resolvía el id de su hoja a mano: con una `sheetIdFor` que leía
 * `SHEET_ID_<CLINICA>` (touron ni la llamaba, fades y el registro construían el
 * nombre sin cambiar los guiones, así que una clínica con guion nunca coincidía)
 * o leyendo el entorno directamente (template, el adaptador genérico). Ahora
 * todos resuelven por `hojaDeClinica` (`_lib/hojas.ts`), la única puerta.
 *
 * Lo que este fichero DEMUESTRA, no afirma:
 *
 * 1. Equivalencia: sin `SHEET_ID_*` en el entorno —como está producción— cada
 *    una de las siete clínicas escribe en el MISMO id que resuelve
 *    `hojaDeClinica`. No hay clínica escribiendo en una hoja distinta de la que
 *    cree.
 * 2. La variable de la clínica manda: se escribe en ESA hoja (con el nombre de
 *    variable que resuelve `nombreVarHoja`: guiones a guiones bajos).
 * 3. Sin variable, lo que no tiene hoja por defecto sigue nombrando lo que falta
 *    con el mensaje de siempre.
 *
 * El id se observa en las peticiones reales a Sheets (`spreadsheetId` de la
 * URL), nunca leyendo una constante interna.
 */
import { afterEach, describe, expect, it } from "vitest";
import type { Env, LeadAdapter, LeadRow } from "../functions/api/adapters/base";
import { resetSheetsFetch, setSheetsFetch, type FetchLike } from "../functions/api/adapters/sheets";
import { hojaDeClinica } from "../functions/api/_lib/hojas";
import { requiredIngestaHeader } from "../functions/api/_lib/sheetContract";
import { genericSheetAdapter } from "../functions/api/adapters/registry";
import {
  BARBARA_LIZAUR_LEADS_HEADER,
  BARBARA_LIZAUR_SHEET_ID_DEFAULT,
  barbaraLizaurAdapter,
} from "../functions/api/adapters/barbara-lizaur";
import {
  DOCTOR_TOURON_SHEET_ID_DEFAULT,
  DOCTOR_TOURON_SHEET_HEADER,
  doctorTouronAdapter,
} from "../functions/api/adapters/doctor-touron";
import { FADES_SHEET_HEADER, FADES_SHEET_ID_DEFAULT, fadesAdapter } from "../functions/api/adapters/fades";
import { GOI_LEADS_HEADER, GOI_SHEET_ID_DEFAULT, goiAdapter } from "../functions/api/adapters/goi";
import { KP_DENTAL_SHEET_ID_DEFAULT, kpDentalAdapter } from "../functions/api/adapters/kp-dental";
import {
  LAHERA_DENTAL_SHEET_HEADER,
  LAHERA_DENTAL_SHEET_ID,
  laheraDentalAdapter,
} from "../functions/api/adapters/lahera-dental";
import {
  TRINIDAD_FONOLLA_LEADS_HEADER,
  TRINIDAD_FONOLLA_SHEET_ID_DEFAULT,
  trinidadFonollaAdapter,
} from "../functions/api/adapters/trinidad-fonolla";
import { templateAdapter } from "../functions/api/adapters/template";

/** Las siete clínicas con adaptador propio y hoja conocida. */
const ADAPTADOR_POR_CLINICA: Record<string, LeadAdapter> = {
  goi: goiAdapter,
  fades: fadesAdapter,
  "doctor-touron": doctorTouronAdapter,
  "barbara-lizaur": barbaraLizaurAdapter,
  "trinidad-fonolla": trinidadFonollaAdapter,
  "kp-dental": kpDentalAdapter,
  "lahera-dental": laheraDentalAdapter,
};

/**
 * Fila 1 que devuelve la hoja falsa: la cabecera que cada clínica declara. Un
 * flujo que sí completa la escritura demuestra el destino mejor que uno que se
 * corta antes de escribir.
 */
const CABECERA_POR_CLINICA: Record<string, readonly string[]> = {
  goi: GOI_LEADS_HEADER,
  fades: FADES_SHEET_HEADER,
  "doctor-touron": DOCTOR_TOURON_SHEET_HEADER,
  "barbara-lizaur": BARBARA_LIZAUR_LEADS_HEADER,
  "trinidad-fonolla": TRINIDAD_FONOLLA_LEADS_HEADER,
  "kp-dental": requiredIngestaHeader(),
  "lahera-dental": LAHERA_DENTAL_SHEET_HEADER,
};

function lead(clinic: string): LeadRow {
  return {
    nombre: "Ana Pérez",
    telefono: "600111222",
    email: "ana@example.com",
    horario: "tarde",
    slug: "impl",
    consent: true,
    clinic,
    utms: { utm_source: "meta", utm_campaign: "implantes" },
  };
}

async function makeSaJson(): Promise<string> {
  const kp = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const der = await crypto.subtle.exportKey("pkcs8", kp.privateKey);
  const pem = `-----BEGIN PRIVATE KEY-----\n${Buffer.from(der)
    .toString("base64")
    .match(/.{1,64}/g)!
    .join("\n")}\n-----END PRIVATE KEY-----\n`;
  return JSON.stringify({ client_email: "test@proj.iam.gserviceaccount.com", private_key: pem });
}

const SA = await makeSaJson();

interface Llamada {
  url: string;
  method: string;
}

/**
 * Google Sheets falso: la fila 1 de `header` en cualquier pestaña y las
 * escrituras en 200. Todo lo que el adaptador pide queda en `llamadas`, que es
 * de donde se lee el `spreadsheetId` realmente usado.
 */
function hojasFalsas(header: readonly string[]): { llamadas: Llamada[]; fetchFn: FetchLike } {
  const llamadas: Llamada[] = [];
  const fetchFn: FetchLike = async (url, init) => {
    if (url.startsWith("https://oauth2.googleapis.com/token")) {
      return Response.json({ access_token: "token-de-prueba", expires_in: 3600 });
    }
    const method = (init?.method ?? "GET").toUpperCase();
    llamadas.push({ url, method });
    if (method !== "GET") return Response.json({});
    if (url.includes("includeGridData=true")) {
      const rango = new URL(url).searchParams.get("ranges") ?? "";
      const tab = rango.split("!")[0].replace(/^'|'$/g, "");
      return Response.json({
        sheets: [
          {
            properties: { title: tab },
            data: [
              {
                rowData: [
                  { values: header.map((name) => ({ userEnteredValue: { stringValue: name } })) },
                ],
              },
            ],
          },
        ],
      });
    }
    if (url.includes("/values/")) return Response.json({ values: [header] });
    return Response.json({ sheets: [{ properties: { title: "LEADS" } }] });
  };
  return { llamadas, fetchFn };
}

/** Ids de hoja que el adaptador usó, en orden de aparición y sin repetir. */
async function idsDeHojaUsados(
  adapter: LeadAdapter,
  clinic: string,
  env: Env,
  header: readonly string[],
): Promise<string[]> {
  const { llamadas, fetchFn } = hojasFalsas(header);
  setSheetsFetch(fetchFn);
  try {
    await adapter.persistLead(lead(clinic), env);
  } finally {
    resetSheetsFetch();
  }
  const ids = llamadas
    .filter((llamada) => llamada.url.includes("sheets.googleapis.com"))
    .map((llamada) => /\/v4\/spreadsheets\/([^/?]+)/.exec(llamada.url)?.[1] ?? "");
  return [...new Set(ids.filter((id) => id.length > 0))];
}

afterEach(() => {
  resetSheetsFetch();
});

describe("equivalencia · cada clínica escribe en la hoja que resuelve hojaDeClinica", () => {
  it("sin SHEET_ID_* (como producción), las siete clínicas escriben en el mismo id que resuelve hojaDeClinica", async () => {
    for (const [clinic, adapter] of Object.entries(ADAPTADOR_POR_CLINICA)) {
      const esperado = hojaDeClinica(clinic, {});
      expect(esperado, `${clinic}: hojaDeClinica no resuelve nada`).toBeTruthy();
      const ids = await idsDeHojaUsados(adapter, clinic, { GOOGLE_SA_JSON: SA }, CABECERA_POR_CLINICA[clinic]);
      expect(ids.length, `${clinic}: el adaptador no tocó ninguna hoja`).toBeGreaterThan(0);
      expect(ids, `${clinic}: escribió en una hoja distinta de la que resuelve hojaDeClinica`).toEqual([
        esperado,
      ]);
    }
  });

  it("sin variable, cada adaptador usa su propio id por defecto (la constante de siempre)", () => {
    // Ancla del contrato anterior: estos son los ids que producción usaba ya.
    expect(hojaDeClinica("barbara-lizaur", {})).toBe(BARBARA_LIZAUR_SHEET_ID_DEFAULT);
    expect(hojaDeClinica("doctor-touron", {})).toBe(DOCTOR_TOURON_SHEET_ID_DEFAULT);
    expect(hojaDeClinica("fades", {})).toBe(FADES_SHEET_ID_DEFAULT);
    expect(hojaDeClinica("goi", {})).toBe(GOI_SHEET_ID_DEFAULT);
    expect(hojaDeClinica("kp-dental", {})).toBe(KP_DENTAL_SHEET_ID_DEFAULT);
    expect(hojaDeClinica("lahera-dental", {})).toBe(LAHERA_DENTAL_SHEET_ID);
    expect(hojaDeClinica("trinidad-fonolla", {})).toBe(TRINIDAD_FONOLLA_SHEET_ID_DEFAULT);
  });
});

describe("goi · la hoja sale de hojaDeClinica", () => {
  it("sin SHEET_ID_GOI escribe en GOI_SHEET_ID_DEFAULT", async () => {
    const ids = await idsDeHojaUsados(goiAdapter, "goi", { GOOGLE_SA_JSON: SA }, GOI_LEADS_HEADER);
    expect(ids).toEqual([GOI_SHEET_ID_DEFAULT]);
  });

  it("con SHEET_ID_GOI escribe en ESA hoja, no en la de por defecto", async () => {
    const ids = await idsDeHojaUsados(
      goiAdapter,
      "goi",
      { GOOGLE_SA_JSON: SA, SHEET_ID_GOI: "hoja-goi-explicita" },
      GOI_LEADS_HEADER,
    );
    expect(ids).toEqual(["hoja-goi-explicita"]);
  });
});

describe("kp-dental · la hoja sale de hojaDeClinica", () => {
  it("sin SHEET_ID_KP_DENTAL escribe en KP_DENTAL_SHEET_ID_DEFAULT", async () => {
    const ids = await idsDeHojaUsados(
      kpDentalAdapter,
      "kp-dental",
      { GOOGLE_SA_JSON: SA },
      requiredIngestaHeader(),
    );
    expect(ids).toEqual([KP_DENTAL_SHEET_ID_DEFAULT]);
  });

  it("con SHEET_ID_KP_DENTAL escribe en ESA hoja (el nombre con guiones bajos)", async () => {
    const ids = await idsDeHojaUsados(
      kpDentalAdapter,
      "kp-dental",
      { GOOGLE_SA_JSON: SA, SHEET_ID_KP_DENTAL: "hoja-kp-explicita" },
      requiredIngestaHeader(),
    );
    expect(ids).toEqual(["hoja-kp-explicita"]);
  });
});

describe("lahera-dental · la hoja sale de hojaDeClinica", () => {
  it("sin SHEET_ID_LAHERA_DENTAL escribe en LAHERA_DENTAL_SHEET_ID", async () => {
    const ids = await idsDeHojaUsados(
      laheraDentalAdapter,
      "lahera-dental",
      { GOOGLE_SA_JSON: SA },
      LAHERA_DENTAL_SHEET_HEADER,
    );
    expect(ids).toEqual([LAHERA_DENTAL_SHEET_ID]);
  });

  it("con SHEET_ID_LAHERA_DENTAL escribe en ESA hoja y no pierde la guarda", async () => {
    const ids = await idsDeHojaUsados(
      laheraDentalAdapter,
      "lahera-dental",
      { GOOGLE_SA_JSON: SA, SHEET_ID_LAHERA_DENTAL: "hoja-lahera-explicita" },
      LAHERA_DENTAL_SHEET_HEADER,
    );
    expect(ids).toEqual(["hoja-lahera-explicita"]);
  });
});

describe("trinidad-fonolla · la hoja sale de hojaDeClinica", () => {
  it("sin SHEET_ID_TRINIDAD_FONOLLA escribe en TRINIDAD_FONOLLA_SHEET_ID_DEFAULT", async () => {
    const ids = await idsDeHojaUsados(
      trinidadFonollaAdapter,
      "trinidad-fonolla",
      { GOOGLE_SA_JSON: SA },
      TRINIDAD_FONOLLA_LEADS_HEADER,
    );
    expect(ids).toEqual([TRINIDAD_FONOLLA_SHEET_ID_DEFAULT]);
  });

  it("con SHEET_ID_TRINIDAD_FONOLLA escribe en ESA hoja", async () => {
    const ids = await idsDeHojaUsados(
      trinidadFonollaAdapter,
      "trinidad-fonolla",
      { GOOGLE_SA_JSON: SA, SHEET_ID_TRINIDAD_FONOLLA: "hoja-trinidad-explicita" },
      TRINIDAD_FONOLLA_LEADS_HEADER,
    );
    expect(ids).toEqual(["hoja-trinidad-explicita"]);
  });
});

describe("barbara-lizaur · la hoja sale de hojaDeClinica", () => {
  it("con SHEET_ID_BARBARA_LIZAUR escribe en ESA hoja, no en la de por defecto", async () => {
    const ids = await idsDeHojaUsados(
      barbaraLizaurAdapter,
      "barbara-lizaur",
      { GOOGLE_SA_JSON: SA, SHEET_ID_BARBARA_LIZAUR: "hoja-barbara-explicita" },
      BARBARA_LIZAUR_LEADS_HEADER,
    );
    expect(ids).toEqual(["hoja-barbara-explicita"]);
  });
});

describe("doctor-touron · la hoja sale de hojaDeClinica", () => {
  it("con SHEET_ID_DOCTOR_TOURON escribe en ESA hoja (la antigua `sheetIdFor` no se llamaba)", async () => {
    const ids = await idsDeHojaUsados(
      doctorTouronAdapter,
      "doctor-touron",
      { GOOGLE_SA_JSON: SA, SHEET_ID_DOCTOR_TOURON: "hoja-touron-explicita" },
      DOCTOR_TOURON_SHEET_HEADER,
    );
    expect(ids).toEqual(["hoja-touron-explicita"]);
  });
});

describe("fades · la hoja sale de hojaDeClinica", () => {
  it("con SHEET_ID_FADES escribe en ESA hoja (el nombre con guiones bajos)", async () => {
    const ids = await idsDeHojaUsados(
      fadesAdapter,
      "fades",
      { GOOGLE_SA_JSON: SA, SHEET_ID_FADES: "hoja-fades-explicita" },
      FADES_SHEET_HEADER,
    );
    expect(ids).toEqual(["hoja-fades-explicita"]);
  });
});

describe("template · la hoja sale de hojaDeClinica", () => {
  it("con SHEET_ID_TEMPLATE (con espacios alrededor) escribe en el id recortado", async () => {
    const ids = await idsDeHojaUsados(
      templateAdapter,
      "template",
      { GOOGLE_SA_JSON: SA, SHEET_ID_TEMPLATE: "  hoja-template-explicita  " },
      [],
    );
    expect(ids).toEqual(["hoja-template-explicita"]);
  });

  it("sin SHEET_ID_TEMPLATE sigue nombrando lo que falta (no inventa una hoja)", async () => {
    setSheetsFetch(hojasFalsas([]).fetchFn);
    await expect(templateAdapter.persistLead(lead("template"), { GOOGLE_SA_JSON: SA })).rejects.toThrow(
      "missing SHEET_ID_TEMPLATE",
    );
  });
});

describe("adaptador genérico · la hoja sale de hojaDeClinica", () => {
  it("una clínica con guion lee SHEET_ID_<CLINICA> con guiones bajos", async () => {
    await expect(
      genericSheetAdapter.persistLead(lead("sanchez-arranz"), { SHEET_ID_SANCHEZ_ARRANZ: "hoja-generica" }),
    ).resolves.toBeUndefined();
  });

  it("sin variable sigue fallando con el mensaje explícito de siempre", async () => {
    await expect(genericSheetAdapter.persistLead(lead("sanchez-arranz"), {})).rejects.toThrow(
      "missing SHEET_ID_SANCHEZ-ARRANZ",
    );
    await expect(genericSheetAdapter.persistLead(lead("template"), {})).rejects.toThrow(
      "missing SHEET_ID_TEMPLATE",
    );
  });
});
