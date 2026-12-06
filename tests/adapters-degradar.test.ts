/**
 * Regla de la casa: una columna ausente en la hoja de la clínica NUNCA aborta el
 * alta.
 *
 * El caso que lo costó: la clínica cambió una cabecera, el adaptador lanzó y el
 * paciente vio «Ups, no hemos podido enviar tus datos» (un 502 real con el lead
 * perdido). La regla que se fija aquí, por adaptador:
 *
 *   - columna ausente con cabecera viva → se escribe todo lo demás, se avisa con
 *     `<clinica>_leads_columnas_faltantes` y la lista de nombres que faltan, y el
 *     alta sigue con su resultado normal (`lead_id` cuando lo tiene);
 *   - cabecera vacía (no hay ninguna columna donde escribir) → se conserva el
 *     fallo: degradar ahí sería perder el lead en silencio, y para eso está la red
 *     de seguridad `LEAD_SIN_GUARDAR`.
 *
 * Lahera, Bárbara Lizaur y Trinidad Fonollá ya degradaban con su propio
 * marcador: se fija aquí para que nadie lo revierta.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env, LeadRow } from "../functions/api/adapters/base";
import {
  clearAccessTokenCache,
  clearDentalaraSheetGidCache,
  resetSheetsFetch,
  setSheetsFetch,
  type FetchLike,
} from "../functions/api/adapters/sheets";
import { requiredIngestaHeader } from "../functions/api/_lib/sheetContract";
import {
  KP_LEADS_COLUMN_WARN_KEY,
  KP_SHEET_TAB_LEADS,
  kpDentalAdapter,
} from "../functions/api/adapters/kp-dental";
import {
  GOI_LEADS_COLUMN_WARN_KEY,
  GOI_LEADS_HEADER,
  GOI_SHEET_TAB_LEADS,
  goiAdapter,
} from "../functions/api/adapters/goi";
import {
  DOCTOR_TOURON_LEADS_COLUMN_WARN_KEY,
  DOCTOR_TOURON_RAW_HEADER,
  DOCTOR_TOURON_RAW_TAB,
  DOCTOR_TOURON_SHEET_HEADER,
  SHEET_TAB_DOCTOR_TOURON,
  doctorTouronAdapter,
} from "../functions/api/adapters/doctor-touron";
import {
  FADES_LEADS_COLUMN_WARN_KEY,
  FADES_SHEET_HEADER,
  SHEET_TAB_FADES,
  fadesAdapter,
} from "../functions/api/adapters/fades";
import {
  SANCHEZ_ARRANZ_LEADS_COLUMN_WARN_KEY,
  SANCHEZ_IMPLANTES_HEADER,
  SANCHEZ_RAW_HEADER,
  SANCHEZ_RAW_TAB,
  sanchezArranzAdapter,
} from "../functions/api/adapters/sanchez-arranz";
import {
  DENTALARA_COMERCIAL_HEADER,
  DENTALARA_LEADS_COLUMN_WARN_KEY,
  DENTALARA_RAW_HEADER,
  DENTALARA_RAW_TAB,
  DENTALARA_TAB_COMERCIAL,
  dentalaraAdapter,
} from "../functions/api/adapters/dentalara";
import {
  BARBARA_LIZAUR_INGESTA_LOG_KEY,
  BARBARA_LIZAUR_LEADS_HEADER,
  SHEET_TAB_BARBARA_LIZAUR,
  barbaraLizaurAdapter,
} from "../functions/api/adapters/barbara-lizaur";
import {
  SHEET_TAB_TRINIDAD_FONOLLA,
  TRINIDAD_FONOLLA_LEADS_HEADER,
  TRINIDAD_FONOLLA_LEADS_LOG_KEY,
  trinidadFonollaAdapter,
} from "../functions/api/adapters/trinidad-fonolla";

/* -------------------------------------------------------------------------- *
 * Doble de la API de Sheets: token, grid (`includeGridData`), metadatos de gid,
 * `values` (GET/PUT/append), `values:batchUpdate` y `spreadsheets:batchUpdate`.
 * ------------------------------------------------------------------------ */

interface FakeTab {
  header: string[];
  /** Filas de datos desde la fila 2. */
  rows: string[][];
}

interface Call {
  kind: string;
  tab?: string;
  range?: string;
  method: string;
  url: string;
  body?: unknown;
}

function columnIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Lee un rango A1 del tab en memoria (fila 1 incluida). */
function readRange(sheet: FakeTab, range: string): string[][] {
  if (range === "1:1") return sheet.header.length > 0 ? [sheet.header] : [];
  const column = /^([A-Z]+):([A-Z]+)$/.exec(range);
  if (column) {
    const from = columnIndex(column[1]);
    const to = columnIndex(column[2]);
    return [sheet.header, ...sheet.rows].map((row) =>
      Array.from({ length: to - from + 1 }, (_, i) => row[from + i] ?? ""),
    );
  }
  const block = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(range);
  if (block) {
    const fromColumn = columnIndex(block[1]);
    const fromRow = Number(block[2]);
    const toRow = Number(block[4]);
    return [sheet.header, ...sheet.rows].slice(fromRow - 1, toRow).map((row) =>
      Array.from(
        { length: Math.max(Math.max(sheet.header.length, row.length) - fromColumn, 0) },
        (_, i) => row[fromColumn + i] ?? "",
      ),
    );
  }
  return sheet.header.length > 0 ? [sheet.header] : [];
}

function fakeSheets(tabs: Record<string, FakeTab>) {
  const calls: Call[] = [];
  const titles = Object.keys(tabs);
  const gidOf = (tab: string) => 500 + Math.max(0, titles.indexOf(tab));
  const titleOfGid = (gid: number) => titles[gid - 500];

  const writeCells = (
    sheet: FakeTab,
    sheetRow: number,
    startColumn: number,
    values: string[],
  ): void => {
    const target =
      sheetRow === 1 ? sheet.header : (() => {
        while (sheet.rows.length < sheetRow - 1) sheet.rows.push([]);
        return sheet.rows[sheetRow - 2];
      })();
    while (target.length < startColumn + values.length) target.push("");
    values.forEach((value, i) => {
      target[startColumn + i] = value;
    });
  };

  const fetchFn: FetchLike = async (url, init) => {
    const method = init?.method ?? "GET";
    if (url === "https://oauth2.googleapis.com/token") {
      calls.push({ kind: "token", method, url });
      return Response.json({ access_token: "tok-test", expires_in: 3600 });
    }
    const decoded = decodeURIComponent(url);

    if (method === "GET" && decoded.includes("includeGridData=true")) {
      const rangeParam = /[?&]ranges=([^&]+)/.exec(decoded)?.[1] ?? "";
      const [tabRaw, a1 = ""] = rangeParam.split("!");
      const tab = tabRaw.replace(/^'|'$/g, "");
      calls.push({ kind: "grid", tab, range: a1, method, url: decoded });
      const sheet = tabs[tab];
      if (!sheet) return new Response("not found", { status: 404 });
      const rowData = [sheet.header, ...sheet.rows].map((row) => {
        const width = Math.max(sheet.header.length, row.length);
        return {
          // Google omite las celdas vacías del grid.
          values: Array.from({ length: width }, (_, i) =>
            (row[i] ?? "") === "" ? {} : { userEnteredValue: { stringValue: row[i] } },
          ),
        };
      });
      return Response.json({
        sheets: [{ properties: { title: tab, sheetId: gidOf(tab) }, data: [{ rowData }] }],
      });
    }

    if (decoded.includes("/values:batchUpdate")) {
      const body = JSON.parse(String(init?.body)) as {
        data: Array<{ range: string; values: string[][] }>;
      };
      calls.push({ kind: "values-update", method, url: decoded, body });
      for (const entry of body.data) {
        const match = /^'?(.+?)'?!([A-Z]+)(\d+)(?::[A-Z]+\d+)?$/.exec(entry.range);
        if (!match) return new Response("bad range", { status: 400 });
        const sheet = tabs[match[1]];
        if (!sheet) return new Response("not found", { status: 404 });
        writeCells(sheet, Number(match[3]), columnIndex(match[2]), entry.values[0] ?? []);
      }
      return Response.json({ spreadsheetId: "fake", responses: [] });
    }

    if (decoded.endsWith(":batchUpdate")) {
      const body = JSON.parse(String(init?.body)) as {
        requests: Array<Record<string, any>>;
      };
      calls.push({ kind: "batch-update", method, url: decoded, body });
      for (const request of body.requests) {
        const target = request.appendCells ?? request.updateCells;
        if (!target) continue;
        const sheet = tabs[titleOfGid(Number(target.sheetId ?? target.range?.sheetId))];
        if (!sheet) return new Response("unknown sheet", { status: 400 });
        const values = (target.rows?.[0]?.values ?? []).map((cell: { userEnteredValue?: { stringValue?: string } }) =>
          String(cell?.userEnteredValue?.stringValue ?? ""),
        );
        const sheetRow = request.updateCells
          ? Number(request.updateCells.range.startRowIndex) + 1
          : sheet.rows.length + 2;
        writeCells(sheet, sheetRow, Number(request.updateCells?.range?.startColumnIndex ?? 0), values);
      }
      return Response.json({ spreadsheetId: "fake", replies: [] });
    }

    if (method === "GET" && !decoded.includes("/values/")) {
      // Metadatos del spreadsheet (gid de cada pestaña).
      calls.push({ kind: "metadata", method, url: decoded });
      return Response.json({
        sheets: titles.map((title) => ({ properties: { sheetId: gidOf(title), title } })),
      });
    }

    const afterValues = decoded.slice(decoded.indexOf("/values/") + "/values/".length);
    const isAppend = afterValues.includes(":append");
    const rawRange = isAppend
      ? afterValues.slice(0, afterValues.indexOf(":append"))
      : afterValues.split("?")[0];
    // El rango puede ser solo el tab (`'LEADS'`) o llevar la celda detrás.
    const bang = rawRange.indexOf("!");
    const tab = (bang >= 0 ? rawRange.slice(0, bang) : rawRange).replace(/^'|'$/g, "");
    const range = bang >= 0 ? rawRange.slice(bang + 1) : "";
    const sheet = tabs[tab];

    if (isAppend) {
      const body = JSON.parse(String(init?.body)) as { values: string[][] };
      calls.push({ kind: "values-append", tab, range, method, url: decoded, body });
      if (!sheet) return new Response("not found", { status: 404 });
      sheet.rows.push(body.values[0] ?? []);
      return Response.json({ updates: { updatedRange: `'${tab}'!A${sheet.rows.length + 1}` } });
    }

    if (method === "PUT") {
      const body = JSON.parse(String(init?.body)) as { values: string[][] };
      calls.push({ kind: "values-put", tab, range, method, url: decoded, body });
      if (!sheet) return new Response("not found", { status: 404 });
      const block = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(range);
      if (block) writeCells(sheet, Number(block[2]), columnIndex(block[1]), body.values[0] ?? []);
      return Response.json({});
    }

    calls.push({ kind: "values-get", tab, range, method, url: decoded });
    if (!sheet) return new Response("not found", { status: 404 });
    return Response.json({ values: readRange(sheet, range) });
  };

  return { fetchFn, calls };
}

function sheet(header: readonly string[]): FakeTab {
  return { header: [...header], rows: [] };
}

/** Cabecera a la que le falta UNA de las columnas que el adaptador usa. */
function sinColumna(header: readonly string[], name: string): string[] {
  return header.filter((column) => column !== name);
}

function wroteName(sheetTab: FakeTab): boolean {
  return sheetTab.rows.some((row) => row.includes("Ana Pérez"));
}

const lead: LeadRow = {
  nombre: "Ana Pérez",
  telefono: "+34600111222",
  email: "ana@example.com",
  horario: "tarde",
  slug: "implantes",
  consent: true,
};

let saJson = "";
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  clearAccessTokenCache();
  clearDentalaraSheetGidCache();
  if (!saJson) {
    const pair = await crypto.subtle.generateKey(
      { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true,
      ["sign", "verify"],
    );
    const der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
    let bin = "";
    for (const byte of der) bin += String.fromCharCode(byte);
    const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(bin)}\n-----END PRIVATE KEY-----\n`;
    saJson = JSON.stringify({ client_email: "test@test.iam.gserviceaccount.com", private_key: pem });
  }
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  warn.mockRestore();
  resetSheetsFetch();
  clearAccessTokenCache();
  clearDentalaraSheetGidCache();
});

const env = (): Env => ({ GOOGLE_SA_JSON: saJson });

/** El aviso de columnas ausentes de un adaptador, si lo hubo. */
function avisoDe(marker: string): unknown[] | undefined {
  const call = warn.mock.calls.find((args) => args[0] === marker);
  return call?.[1] as unknown[] | undefined;
}

/* -------------------------------------------------------------------------- *
 * kp-dental: una columna ausente en `LEADS` ya no tira el alta.
 * (La fila 1 vacía sigue fallando: no hay columna donde escribir y el lead
 * queda copiado por `LEAD_SIN_GUARDAR`. Ver tests/kp-dental-implantes.test.ts.)
 * ------------------------------------------------------------------------ */

describe("kp-dental degrada sin abortar el alta", () => {
  /** Cabecera del estándar (34 columnas, A..AH). */
  function KP_LEADS_HEADER(): string[] {
    return [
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
  }

  function tabs(header: readonly string[]) {
    const leads = sheet(header);
    return { leads, tabs: { [KP_SHEET_TAB_LEADS]: leads } };
  }

  it("sin columna de teléfono: escribe el resto, avisa y devuelve el alta", async () => {
    const { leads, tabs: fixture } = tabs(sinColumna(KP_LEADS_HEADER(), "TELEFONO"));
    setSheetsFetch(fakeSheets(fixture).fetchFn);

    const result = await kpDentalAdapter.persistLead(lead, env());

    expect(result).toMatchObject({ id: expect.any(String) });
    expect(avisoDe(KP_LEADS_COLUMN_WARN_KEY)).toEqual(["TELEFONO"]);
    expect(wroteName(leads)).toBe(true);
  });

  it("una columna de atribución ausente tampoco aborta: se pierde la atribución, no el paciente", async () => {
    const { leads, tabs: fixture } = tabs(sinColumna(KP_LEADS_HEADER(), "UTM_TERM"));
    setSheetsFetch(fakeSheets(fixture).fetchFn);

    const result = await kpDentalAdapter.persistLead(lead, env());

    expect(result).toMatchObject({ id: expect.any(String) });
    expect(avisoDe(KP_LEADS_COLUMN_WARN_KEY)).toEqual(["UTM_TERM"]);
    expect(wroteName(leads)).toBe(true);
  });

  it("con la cabecera completa no avisa", async () => {
    const { leads, tabs: fixture } = tabs(KP_LEADS_HEADER());
    setSheetsFetch(fakeSheets(fixture).fetchFn);

    await kpDentalAdapter.persistLead(lead, env());

    expect(warn).not.toHaveBeenCalled();
    expect(wroteName(leads)).toBe(true);
  });
});

/* -------------------------------------------------------------------------- *
 * goi: `LEADS` es la ÚNICA pestaña de leads.
 * ------------------------------------------------------------------------ */

describe("goi degrada sin abortar el alta", () => {
  function tabs(header: readonly string[]) {
    const leads = sheet(header);
    return {
      leads,
      tabs: { [GOI_SHEET_TAB_LEADS]: leads },
    };
  }

  it("sin EMAIL en LEADS: escribe el resto y avisa", async () => {
    const { leads, tabs: fixture } = tabs(sinColumna(GOI_LEADS_HEADER, "EMAIL"));
    setSheetsFetch(fakeSheets(fixture).fetchFn);

    await goiAdapter.persistLead(lead, env());

    expect(avisoDe(GOI_LEADS_COLUMN_WARN_KEY)).toEqual(["EMAIL"]);
    expect(wroteName(leads)).toBe(true);
  });

  it("con la cabecera completa no avisa", async () => {
    const { leads, tabs: fixture } = tabs(GOI_LEADS_HEADER);
    setSheetsFetch(fakeSheets(fixture).fetchFn);

    await goiAdapter.persistLead(lead, env());

    expect(warn).not.toHaveBeenCalled();
    expect(wroteName(leads)).toBe(true);
  });
});

/* -------------------------------------------------------------------------- *
 * fades: pestaña de la clínica (posición declarada) + `LEADS` consolidada.
 * ------------------------------------------------------------------------ */

describe("fades degrada sin abortar el alta", () => {
  function tabs(header: readonly string[]) {
    const clinica = sheet(header);
    return {
      clinica,
      tabs: {
        [SHEET_TAB_FADES]: clinica,
        LEADS: sheet(requiredIngestaHeader()),
      },
    };
  }

  it("sin EMAIL en la pestaña de la clínica: escribe el resto y avisa", async () => {
    const { clinica, tabs: fixture } = tabs(sinColumna(FADES_SHEET_HEADER, "EMAIL"));
    setSheetsFetch(fakeSheets(fixture).fetchFn);

    await fadesAdapter.persistLead(lead, env());

    expect(avisoDe(FADES_LEADS_COLUMN_WARN_KEY)).toEqual(["EMAIL"]);
    expect(wroteName(clinica)).toBe(true);
  });

  it("con la cabecera completa no avisa", async () => {
    const { clinica, tabs: fixture } = tabs(FADES_SHEET_HEADER);
    setSheetsFetch(fakeSheets(fixture).fetchFn);

    await fadesAdapter.persistLead(lead, env());

    expect(warn).not.toHaveBeenCalled();
    expect(wroteName(clinica)).toBe(true);
  });
});

/* -------------------------------------------------------------------------- *
 * doctor-touron: pestaña de la clínica + ingesta bruta `LEADS`.
 * ------------------------------------------------------------------------ */

describe("doctor-touron degrada sin abortar el alta", () => {
  function tabs(header: readonly string[]) {
    const clinica = sheet(header);
    return {
      clinica,
      tabs: {
        [SHEET_TAB_DOCTOR_TOURON]: clinica,
        [DOCTOR_TOURON_RAW_TAB]: sheet(DOCTOR_TOURON_RAW_HEADER),
      },
    };
  }

  it("sin EMAIL en la pestaña de la clínica: escribe el resto y avisa", async () => {
    const { clinica, tabs: fixture } = tabs(sinColumna(DOCTOR_TOURON_SHEET_HEADER, "EMAIL"));
    setSheetsFetch(fakeSheets(fixture).fetchFn);

    await doctorTouronAdapter.persistLead(lead, env());

    expect(avisoDe(DOCTOR_TOURON_LEADS_COLUMN_WARN_KEY)).toEqual(["EMAIL"]);
    expect(wroteName(clinica)).toBe(true);
  });

  it("con las cabeceras completas no avisa", async () => {
    const { clinica, tabs: fixture } = tabs(DOCTOR_TOURON_SHEET_HEADER);
    setSheetsFetch(fakeSheets(fixture).fetchFn);

    await doctorTouronAdapter.persistLead(lead, env());

    expect(warn).not.toHaveBeenCalled();
    expect(wroteName(clinica)).toBe(true);
  });
});

/* -------------------------------------------------------------------------- *
 * sanchez-arranz: familia (implantes) + ingesta bruta `LEADS`.
 * ------------------------------------------------------------------------ */

describe("sanchez-arranz degrada sin abortar el alta", () => {
  function tabs(header: readonly string[]) {
    const familia = sheet(header);
    return {
      familia,
      tabs: {
        "LEADS IMPLANTES": familia,
        [SANCHEZ_RAW_TAB]: sheet(SANCHEZ_RAW_HEADER),
      },
    };
  }

  it("sin EMAIL en la pestaña de la familia: escribe el resto y avisa", async () => {
    const { familia, tabs: fixture } = tabs(sinColumna(SANCHEZ_IMPLANTES_HEADER, "EMAIL"));
    setSheetsFetch(fakeSheets(fixture).fetchFn);

    await sanchezArranzAdapter.persistLead(lead, env());

    expect(avisoDe(SANCHEZ_ARRANZ_LEADS_COLUMN_WARN_KEY)).toEqual(["EMAIL"]);
    expect(wroteName(familia)).toBe(true);
  });

  it("con las cabeceras completas no avisa", async () => {
    const { familia, tabs: fixture } = tabs(SANCHEZ_IMPLANTES_HEADER);
    setSheetsFetch(fakeSheets(fixture).fetchFn);

    await sanchezArranzAdapter.persistLead(lead, env());

    expect(warn).not.toHaveBeenCalled();
    expect(wroteName(familia)).toBe(true);
  });
});

/* -------------------------------------------------------------------------- *
 * dentalara: pestaña RRHH (una sola llamada con formato) + `LEADS` bruta.
 * ------------------------------------------------------------------------ */

describe("dentalara degrada sin abortar el alta", () => {
  const reclutamiento: LeadRow = { ...lead, slug: "reclutamiento-comercial" };

  function tabs(rawHeader: readonly string[]) {
    const rrhh = sheet(DENTALARA_COMERCIAL_HEADER);
    return {
      rrhh,
      tabs: {
        [DENTALARA_TAB_COMERCIAL]: rrhh,
        [DENTALARA_RAW_TAB]: sheet(rawHeader),
      },
    };
  }

  it("sin EMAIL en LEADS: la fila de RRHH se escribe, avisa y no aborta", async () => {
    const { rrhh, tabs: fixture } = tabs(sinColumna(DENTALARA_RAW_HEADER, "EMAIL"));
    setSheetsFetch(fakeSheets(fixture).fetchFn);

    await dentalaraAdapter.persistLead(reclutamiento, env());

    expect(avisoDe(DENTALARA_LEADS_COLUMN_WARN_KEY)).toEqual(["EMAIL"]);
    expect(wroteName(rrhh)).toBe(true);
  });

  it("con las cabeceras completas no avisa", async () => {
    const { rrhh, tabs: fixture } = tabs(DENTALARA_RAW_HEADER);
    setSheetsFetch(fakeSheets(fixture).fetchFn);

    await dentalaraAdapter.persistLead(reclutamiento, env());

    expect(warn).not.toHaveBeenCalled();
    expect(wroteName(rrhh)).toBe(true);
  });
});

/* -------------------------------------------------------------------------- *
 * bárbara-lizaur y trinidad-fonolla ya degradaban: se fija su marcador.
 * ------------------------------------------------------------------------ */

describe("barbara-lizaur degrada con su marcador (ya lo hacía)", () => {
  function tabs(header: readonly string[]) {
    const clinica = sheet(header);
    return { clinica, tabs: { [SHEET_TAB_BARBARA_LIZAUR]: clinica } };
  }

  it("sin EMAIL: escribe el resto y avisa", async () => {
    const { clinica, tabs: fixture } = tabs(sinColumna(BARBARA_LIZAUR_LEADS_HEADER, "EMAIL"));
    setSheetsFetch(fakeSheets(fixture).fetchFn);

    await barbaraLizaurAdapter.persistLead(lead, env());

    expect(avisoDe(`${BARBARA_LIZAUR_INGESTA_LOG_KEY}_columnas_faltantes`)).toBe("EMAIL");
    expect(wroteName(clinica)).toBe(true);
  });

  it("con las cabeceras completas no avisa", async () => {
    const { clinica, tabs: fixture } = tabs(BARBARA_LIZAUR_LEADS_HEADER);
    setSheetsFetch(fakeSheets(fixture).fetchFn);

    await barbaraLizaurAdapter.persistLead(lead, env());

    expect(warn).not.toHaveBeenCalled();
    expect(wroteName(clinica)).toBe(true);
  });
});

describe("trinidad-fonolla degrada con su marcador (ya lo hacía)", () => {
  function tabs(header: readonly string[]) {
    const clinica = sheet(header);
    return { clinica, tabs: { [SHEET_TAB_TRINIDAD_FONOLLA]: clinica } };
  }

  it("sin EMAIL: escribe el resto y avisa", async () => {
    const { clinica, tabs: fixture } = tabs(sinColumna(TRINIDAD_FONOLLA_LEADS_HEADER, "EMAIL"));
    setSheetsFetch(fakeSheets(fixture).fetchFn);

    await trinidadFonollaAdapter.persistLead(lead, env());

    expect(avisoDe(`${TRINIDAD_FONOLLA_LEADS_LOG_KEY}_columnas_faltantes`)).toBe("EMAIL");
    expect(wroteName(clinica)).toBe(true);
  });

  it("con la cabecera completa no avisa", async () => {
    const { clinica, tabs: fixture } = tabs(TRINIDAD_FONOLLA_LEADS_HEADER);
    setSheetsFetch(fakeSheets(fixture).fetchFn);

    await trinidadFonollaAdapter.persistLead(lead, env());

    expect(warn).not.toHaveBeenCalled();
    expect(wroteName(clinica)).toBe(true);
  });
});
