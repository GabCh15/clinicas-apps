/**
 * GOI · el alta escribe en UNA sola pestaña: `LEADS`.
 *
 * La hoja de GOI tenía una pestaña por campaña (`LEADS_IMPLANTES`,
 * `LEADS_ESTETICA`, `LEADS NIÑOS`) y una de trabajo (`LEADS_PRUEBA`), y el
 * adaptador escribía en tres de ellas en cada alta. Desde la migración a `LEADS`
 * (34 columnas, con ORIGEN · CAMPAÑA · DETALLE) todo lead entra ahí, venga del
 * slug que venga.
 *
 * Todo corre contra el seam de fetch inyectado: ninguna prueba toca Google.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  GOI_LEADS_COLUMN_WARN_KEY,
  GOI_LEADS_HEADER,
  GOI_LEADS_OWNED_COLUMNS,
  GOI_ORIGEN_WARN_KEY,
  GOI_SHEET_TAB_LEADS,
  goiAdapter,
  goiLeadDetail,
  goiLeadsCells,
  goiOrigenDeLanding,
  resetGoiFetch,
  resolveGoiLeadId,
  setGoiFetch,
} from "../functions/api/adapters/goi";
import { toColLetters, type FetchLike } from "../functions/api/adapters/sheets";
import type { LeadRow } from "../functions/api/adapters/base";
import { handleLeadRequest } from "../functions/api/lead";

const SHEET_ID = "13UH-myAJHopT89n3OiAMpcLqub9jFEOmvrCvoqciB5Q";

/**
 * Fila 1 VIVA de `LEADS`, leída del Sheet el 2026-12-05 (34 columnas, A..AH).
 * Se escribe aquí a mano a propósito: la prueba compara el adaptador contra la
 * hoja medida, no contra su propia declaración.
 */
const LIVE_LEADS_HEADER = [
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

/** Columnas que son de la clínica: la app no las escribe nunca. */
const CLINIC_COLUMNS = [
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
];

/**
 * Id de campaña verificado en este repositorio (nombre leído de la API viva en
 * `tests/campana-dry-run.test.ts`): la fila lleva el id crudo en `UTM_CAMPAIGN`
 * y el nombre legible en `CAMPAÑA`.
 */
const KNOWN_CAMPAIGN_ID = "120250343035310097";
const KNOWN_CAMPAIGN_LABEL = "GOI | PEQUES | CBO 10 | Landing | NOV2026";

function lead(over: Partial<LeadRow> = {}): LeadRow {
  return {
    clinic: "goi",
    nombre: "Lucía Fernández",
    telefono: "+34655123456",
    email: "lucia@example.com",
    horario: "tarde",
    consent: true,
    utms: {
      utm_source: "meta",
      utm_medium: "cpc",
      utm_campaign: "goi-implantes",
      utm_content: "ad-1",
      utm_term: "adset-1",
    },
    ...over,
  };
}

async function makeSaJson(): Promise<string> {
  const kp = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const der = await crypto.subtle.exportKey("pkcs8", kp.privateKey);
  const b64 = Buffer.from(der).toString("base64");
  return JSON.stringify({
    client_email: "goi-test@proj.iam.gserviceaccount.com",
    private_key: `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----\n`,
  });
}

interface FakeTab {
  header: string[];
  rows: string[][];
}

interface RecordedCall {
  tab: string;
  range: string;
  method: string;
  append: boolean;
  url: string;
  body: unknown;
}

function columnIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Sheets en memoria: token, fila 1, columnas, PUT y append. */
function fakeSheets(tabs: Record<string, FakeTab>) {
  const calls: RecordedCall[] = [];
  const fetchFn: FetchLike = async (url, init) => {
    if (url === "https://oauth2.googleapis.com/token") {
      return Response.json({ access_token: "tok", expires_in: 3600 });
    }
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const decoded = decodeURIComponent(url);
    // Lectura del grid (`spreadsheets.get?includeGridData`): cabecera + filas en
    // UNA petición, que es como el adaptador calcula dónde escribir.
    const gridRange = /[?&]ranges=([^&]+)/.exec(decoded)?.[1];
    if (decoded.includes("includeGridData") && gridRange) {
      const raw = decodeURIComponent(gridRange);
      const nombre = raw.split("!")[0].replace(/^'|'$/g, "");
      const sheet = tabs[nombre];
      calls.push({ tab: nombre, range: raw.split("!")[1] ?? "", method, append: false, url: decoded, body });
      if (!sheet) return new Response("tab_not_found", { status: 404 });
      const rowData = [sheet.header, ...sheet.rows].map((cells) => ({
        values: cells.map((cell) => ({ userEnteredValue: { stringValue: cell } })),
      }));
      return Response.json({ sheets: [{ properties: { title: nombre }, data: [{ rowData }] }] });
    }
    const afterValues = decoded.slice(decoded.indexOf("/values/") + "/values/".length);
    const append = afterValues.includes(":append");
    const raw = append ? afterValues.slice(0, afterValues.indexOf(":append")) : afterValues.split("?")[0];
    const match = /^'(.*)'!(.*)$/.exec(raw);
    const tab = match ? match[1] : raw.replace(/^'|'$/g, "");
    const range = match ? match[2] : "";
    calls.push({ tab, range, method, append, url: decoded, body });

    const sheet = tabs[tab];
    if (!sheet) return new Response("not found", { status: 404 });
    if (append) {
      const row = (body as { values: string[][] }).values[0];
      sheet.rows.push(row);
      return Response.json({ updates: { updatedRange: `'${tab}'!A${sheet.rows.length + 1}` } });
    }
    if (method === "PUT") {
      const fila = (body as { values: string[][] }).values[0];
      // Un PUT de una fila entera es el alta anclada: se registra como escritura
      // del alta (`append`) para que las comprobaciones de la fila valgan igual.
      // Un PUT de una celda es la actualización de DETALLE del paso 2, y un PUT
      // sobre `1:1` sería la cabecera.
      if (fila.length > 1 && /^A\d+/.test(range)) {
        calls[calls.length - 1].append = true;
        sheet.rows.push(fila);
        return Response.json({});
      }
      sheet.header = fila;
      return Response.json({});
    }
    if (/^[A-Z]+:[A-Z]+$/.test(range)) {
      const index = columnIndex(range.split(":")[0]);
      // Como la API real: el rango de columna incluye la fila 1 (la cabecera).
      return Response.json({
        values: [[sheet.header[index] ?? ""], ...sheet.rows.map((row) => [row[index] ?? ""])],
      });
    }
    return Response.json({ values: sheet.header.length > 0 ? [sheet.header] : [] });
  };
  return { calls, fetchFn, tabs };
}

/** Una hoja con una `LEADS` viva y las pestañas viejas congeladas y vacías. */
function liveTabs(header: string[] = [...GOI_LEADS_HEADER]): Record<string, FakeTab> {
  return {
    LEADS: { header, rows: [] },
    LEADS_IMPLANTES: { header: [...header], rows: [] },
    LEADS_ESTETICA: { header: [...header], rows: [] },
    "LEADS NIÑOS": { header: [...header], rows: [] },
    LEADS_PRUEBA: { header: [...header], rows: [] },
  };
}

function appends(calls: RecordedCall[], tab: string): RecordedCall[] {
  return calls.filter((call) => call.append && call.tab === tab);
}

function emptyAppends(calls: RecordedCall[]): RecordedCall[] {
  return calls.filter((call) => call.append && call.tab !== GOI_SHEET_TAB_LEADS);
}

function rowOf(call: RecordedCall): string[] {
  return (call.body as { values: string[][] }).values[0];
}

function byName(header: string[], row: string[]): Record<string, string> {
  return Object.fromEntries(header.map((name, i) => [name, row[i] ?? ""]));
}

/**
 * Lo que la hoja guarda de una celda escrita con `USER_ENTERED`.
 *
 * Sheets consume el apóstrofo inicial (marca de entrada) y conserva el resto
 * como texto literal: eso es lo que se lee de vuelta.
 */
function valorGuardado(cell: string): string {
  return cell.startsWith("'") ? cell.slice(1) : cell;
}

const env = (sa: string) => ({ SHEET_ID_GOI: SHEET_ID, GOOGLE_SA_JSON: sa });

afterEach(() => {
  resetGoiFetch();
  vi.restoreAllMocks();
});

describe("GOI · `LEADS` es la cabecera de destino", () => {
  it("declara la fila 1 viva: 34 columnas, A..AH, con el hueco del dueño tal cual", () => {
    expect(GOI_LEADS_HEADER).toEqual(LIVE_LEADS_HEADER);
    expect(GOI_LEADS_HEADER).toHaveLength(34);
    expect(toColLetters(GOI_LEADS_HEADER.length)).toBe("AH");
    // El hueco entre ANOTACIONES e ID es del dueño: se declara vacío, no se
    // inventa un nombre ni se reordena nada.
    expect(GOI_LEADS_HEADER[26]).toBe("");
  });

  it("la app sólo reclama columnas que la hoja tiene, y ninguna de la clínica", () => {
    for (const name of GOI_LEADS_OWNED_COLUMNS) {
      expect(LIVE_LEADS_HEADER).toContain(name);
    }
    for (const name of CLINIC_COLUMNS) {
      expect(GOI_LEADS_OWNED_COLUMNS).not.toContain(name);
    }
  });
});

describe("GOI · ORIGEN por landing", () => {
  it.each([
    ["implantes", "Implantes"],
    ["impl", "Implantes"],
    ["estetica", "Estética"],
    ["alineadores", "Estética"],
    ["navidad", "Estética"],
    ["peques", "Peques"],
    ["niños", "Peques"],
    ["vuelta-cole", "Peques"],
  ])("%s → %s (el servicio, no la campaña)", (slug, origen) => {
    expect(goiOrigenDeLanding(slug)).toEqual({ origen, deducido: true });
  });

  it("un slug sin servicio deducible devuelve el slug y se marca como no deducido", () => {
    expect(goiOrigenDeLanding("campana-nueva")).toEqual({ origen: "campana-nueva", deducido: false });
    expect(goiOrigenDeLanding(undefined)).toEqual({ origen: "", deducido: false });
  });
});

describe("GOI · una sola escritura, en `LEADS`, para cualquier slug", () => {
  it.each(["implantes", "impl", "estetica", "alineadores", "navidad", "peques", "vuelta-cole"])(
    "el slug %s escribe UNA vez en LEADS y no toca ninguna pestaña vieja",
    async (slug) => {
      const sa = await makeSaJson();
      const { calls, fetchFn } = fakeSheets(liveTabs());
      setGoiFetch(fetchFn);

      await goiAdapter.persistLead(lead({ slug }), env(sa));

      const escrituras = calls.filter((call) => call.append);
      expect(escrituras).toHaveLength(1);
      expect(escrituras[0].tab).toBe("LEADS");
      // Acotado al ancho vivo: la fila no puede arrancar fuera de la columna A.
      // Anclada: la fila se escribe en la columna A de la fila calculada (LEADS
      // tiene 34 columnas, A..AH, y se lee una más para no cortar una nueva).
      expect(escrituras[0].method).toBe("PUT");
      expect(escrituras[0].range).toMatch(/^A\d+:A[A-Z]\d+$/);
      expect(emptyAppends(calls)).toHaveLength(0);
      expect(rowOf(escrituras[0])).toHaveLength(34);
    },
  );

  it("un slug viejo y retirado no falla: se acepta y se escribe en LEADS", async () => {
    const sa = await makeSaJson();
    const { calls, fetchFn } = fakeSheets(liveTabs());
    setGoiFetch(fetchFn);

    const res = await handleLeadRequest(
      {
        clinic: "goi",
        slug: "vuelta-cole",
        nombre: "Laura",
        telefono: "655123456",
        email: "",
        horario: "tarde",
        consent: true,
        utms: {},
      },
      env(sa),
      goiAdapter,
    );

    expect(res.status).toBe(200);
    expect(res.json).toEqual({
      ok: true,
      redirect: "/gracias?lead_ok=1",
      lead_id: expect.stringMatching(/^goi-[0-9a-f]{16}$/),
    });
    const escrituras = calls.filter((call) => call.append);
    expect(escrituras).toHaveLength(1);
    expect(escrituras[0].tab).toBe("LEADS");
    expect(byName(GOI_LEADS_HEADER, rowOf(escrituras[0]))["ORIGEN"]).toBe("Peques");
    expect(emptyAppends(calls)).toHaveLength(0);
  });

  it("coloca cada valor bajo su NOMBRE y deja vacías las columnas de la clínica", async () => {
    const sa = await makeSaJson();
    const { calls, fetchFn } = fakeSheets(liveTabs());
    setGoiFetch(fetchFn);

    await goiAdapter.persistLead(lead({ slug: "estetica", horario: "manana" }), env(sa));

    const cell = byName(GOI_LEADS_HEADER, rowOf(appends(calls, "LEADS")[0]));
    expect(cell["FECHA"]).toMatch(/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);
    expect(cell["NOMBRE"]).toBe("Lucía Fernández");
    expect(cell["TELEFONO"]).toBe("'+34655123456");
    expect(cell["EMAIL"]).toBe("lucia@example.com");
    expect(cell["ORIGEN"]).toBe("Estética");
    expect(cell["CAMPAÑA"]).toBe("goi-implantes");
    expect(cell["DETALLE"]).toBe("Horario: Mañana");
    expect(cell["ID"]).toBe(resolveGoiLeadId(lead({ slug: "estetica", horario: "manana" })));
    expect(cell["SLUG"]).toBe("estetica");
    expect(cell["UTM_SOURCE"]).toBe("meta");
    expect(cell["UTM_MEDIUM"]).toBe("cpc");
    expect(cell["UTM_CAMPAIGN"]).toBe("goi-implantes");
    expect(cell["UTM_CONTENT"]).toBe("ad-1");
    expect(cell["UTM_TERM"]).toBe("adset-1");
    // Las columnas de la clínica se quedan vacías: la app no las toca.
    for (const name of CLINIC_COLUMNS) {
      expect(cell[name], name).toBe("");
    }
  });

  it("`CAMPAÑA` lleva el nombre legible del id verificado e `UTM_CAMPAIGN` el id crudo", async () => {
    const sa = await makeSaJson();
    const { calls, fetchFn } = fakeSheets(liveTabs());
    setGoiFetch(fetchFn);

    await goiAdapter.persistLead(
      lead({ slug: "peques", utms: { utm_source: "meta", utm_campaign: KNOWN_CAMPAIGN_ID } }),
      env(sa),
    );

    const cell = byName(GOI_LEADS_HEADER, rowOf(appends(calls, "LEADS")[0]));
    expect(cell["UTM_CAMPAIGN"]).toBe(KNOWN_CAMPAIGN_ID);
    expect(cell["CAMPAÑA"]).toBe(KNOWN_CAMPAIGN_LABEL);
    expect(cell["ORIGEN"]).toBe("Peques");
  });

  it("el niño de /peques va a DETALLE, no a una columna de la clínica", async () => {
    const sa = await makeSaJson();
    const { calls, fetchFn } = fakeSheets(liveTabs());
    setGoiFetch(fetchFn);

    await goiAdapter.persistLead(
      lead({ slug: "peques", hijo: "Marta, 9 años", horario: undefined }),
      env(sa),
    );

    const cell = byName(GOI_LEADS_HEADER, rowOf(appends(calls, "LEADS")[0]));
    expect(cell["DETALLE"]).toBe("Peque: Marta, 9 años");
    expect(cell["MOTIVO DE CONSULTA"]).toBe("");
    expect(cell["ORIGEN"]).toBe("Peques");
  });
});

describe("GOI · importes y fechas", () => {
  it("la fecha entra en USER_ENTERED (fecha real) y el alta es un solo append", async () => {
    const sa = await makeSaJson();
    const { calls, fetchFn } = fakeSheets(liveTabs());
    setGoiFetch(fetchFn);

    await goiAdapter.persistLead(lead({ slug: "implantes" }), env(sa));

    const escrituras = calls.filter((call) => call.append);
    expect(escrituras).toHaveLength(1);
    // Escritura anclada con USER_ENTERED: la fecha entra como fecha real.
    expect(escrituras[0].method).toBe("PUT");
    expect(escrituras[0].url).toContain("valueInputOption=USER_ENTERED");
    // `dd/mm/yyyy hh:mm` en hora de Madrid: con USER_ENTERED la hoja la guarda
    // como fecha, que es lo que ordena y filtra la clínica.
    const fecha = byName(GOI_LEADS_HEADER, rowOf(escrituras[0]))["FECHA"];
    expect(fecha).toMatch(/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);
  });

  it("el teléfono se lee de vuelta IDÉNTICO al que llegó (el apóstrofo no queda en la celda)", async () => {
    const sa = await makeSaJson();
    const { calls, fetchFn, tabs } = fakeSheets(liveTabs());
    setGoiFetch(fetchFn);

    for (const telefono of ["+34655123456", "600123123", "+44 7700 900123"]) {
      await goiAdapter.persistLead(lead({ telefono, slug: "implantes" }), env(sa));
    }

    const filas = tabs["LEADS"].rows;
    expect(filas).toHaveLength(3);
    const indice = GOI_LEADS_HEADER.indexOf("TELEFONO");
    for (const [i, telefono] of ["+34655123456", "600123123", "+44 7700 900123"].entries()) {
      // Lo que queda guardado en la hoja (leído de vuelta, sin la marca de
      // entrada) es exactamente el teléfono que envió el paciente: ni se pierde
      // el `+`, ni se comen los ceros, ni se reformatea.
      const guardado = valorGuardado(filas[i][indice]);
      expect(guardado).toBe(telefono);
    }
    // Y lo que viaja en el append es texto: el `'` es la marca de entrada.
    const primera = byName(GOI_LEADS_HEADER, rowOf(appends(calls, "LEADS")[0]));
    expect(primera["TELEFONO"]).toBe("'+34655123456");
  });
});

describe("GOI · degradar, no abortar", () => {
  it("sin EMAIL en la fila 1 escribe el resto y avisa (nunca un 502)", async () => {
    const sa = await makeSaJson();
    const sinEmail = GOI_LEADS_HEADER.filter((name) => name !== "EMAIL");
    const { calls, fetchFn } = fakeSheets(liveTabs(sinEmail));
    setGoiFetch(fetchFn);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const res = await handleLeadRequest(
      {
        clinic: "goi",
        slug: "implantes",
        nombre: "Lucía",
        telefono: "655123456",
        email: "lucia@example.com",
        horario: "tarde",
        consent: true,
        utms: {},
      },
      env(sa),
      goiAdapter,
    );

    expect(res.status).toBe(200);
    const escrituras = appends(calls, "LEADS");
    expect(escrituras).toHaveLength(1);
    const fila = rowOf(escrituras[0]);
    expect(fila).toHaveLength(sinEmail.length);
    const cell = byName(sinEmail, fila);
    // La columna que falta no se inventa y el resto del alta sí entra.
    expect(cell["EMAIL"]).toBeUndefined();
    expect(cell["NOMBRE"]).toBe("Lucía");
    expect(cell["ORIGEN"]).toBe("Implantes");
    expect(warn.mock.calls.find((args) => args[0] === GOI_LEADS_COLUMN_WARN_KEY)?.[1]).toEqual(["EMAIL"]);
  });

  it("con la fila 1 completa no avisa de columnas", async () => {
    const sa = await makeSaJson();
    const { fetchFn } = fakeSheets(liveTabs());
    setGoiFetch(fetchFn);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await goiAdapter.persistLead(lead({ slug: "implantes" }), env(sa));

    expect(warn.mock.calls.some((args) => args[0] === GOI_LEADS_COLUMN_WARN_KEY)).toBe(false);
  });

  it("un slug sin servicio deducible: avisa y escribe el slug como ORIGEN", async () => {
    const sa = await makeSaJson();
    const { calls, fetchFn } = fakeSheets(liveTabs());
    setGoiFetch(fetchFn);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const res = await handleLeadRequest(
      {
        clinic: "goi",
        slug: "campana-nueva",
        nombre: "Lucía",
        telefono: "655123456",
        email: "",
        horario: "tarde",
        consent: true,
        utms: {},
      },
      env(sa),
      goiAdapter,
    );

    expect(res.status).toBe(200);
    const cell = byName(GOI_LEADS_HEADER, rowOf(appends(calls, "LEADS")[0]));
    expect(cell["ORIGEN"]).toBe("campana-nueva");
    expect(warn.mock.calls.find((args) => args[0] === GOI_ORIGEN_WARN_KEY)?.[1]).toBe("campana-nueva");
  });

  it("fila 1 vacía: no hay columna donde alinear y el alta se corta", async () => {
    const sa = await makeSaJson();
    const { calls, fetchFn } = fakeSheets(liveTabs([]));
    setGoiFetch(fetchFn);
    vi.spyOn(console, "warn").mockImplementation(() => {});

    await expect(goiAdapter.persistLead(lead({ slug: "implantes" }), env(sa))).rejects.toThrow(
      /sheets_header_mismatch:LEADS/,
    );
    expect(calls.filter((call) => call.append)).toHaveLength(0);
  });
});

describe("GOI · reintentos sin duplicar", () => {
  it("el ID determinista evita la segunda fila del mismo lead", async () => {
    const sa = await makeSaJson();
    const { calls, fetchFn, tabs } = fakeSheets(liveTabs());
    setGoiFetch(fetchFn);

    await goiAdapter.persistLead(lead({ slug: "estetica" }), env(sa));
    await goiAdapter.persistLead(lead({ slug: "estetica" }), env(sa));

    expect(appends(calls, "LEADS")).toHaveLength(1);
    expect(tabs["LEADS"].rows).toHaveLength(1);
    expect(emptyAppends(calls)).toHaveLength(0);
  });
});

describe("GOI · la fila se arma por nombre, nunca por posición", () => {
  it("una columna de la clínica en medio no desparrama el alta", async () => {
    const sa = await makeSaJson();
    // El dueño metió una columna propia entre EMAIL y ORIGEN: todo lo demás se
    // recoloca por nombre.
    const conExtra = [...GOI_LEADS_HEADER];
    conExtra.splice(4, 0, "OBSERVACIONES INTERNAS");
    const { calls, fetchFn } = fakeSheets(liveTabs(conExtra));
    setGoiFetch(fetchFn);

    await goiAdapter.persistLead(lead({ slug: "implantes" }), env(sa));

    const fila = rowOf(appends(calls, "LEADS")[0]);
    expect(fila).toHaveLength(conExtra.length);
    const cell = byName(conExtra, fila);
    expect(cell["NOMBRE"]).toBe("Lucía Fernández");
    expect(cell["ORIGEN"]).toBe("Implantes");
    expect(cell["OBSERVACIONES INTERNAS"]).toBe("");
    expect(cell["UTM_TERM"]).toBe("adset-1");
  });
});

describe("GOI · DETALLE y celdas puras", () => {
  it("goiLeadDetail sigue siendo texto legible, sin JSON y sin perder valores", () => {
    expect(goiLeadDetail(lead({ horario: undefined }))).toBe("");
    expect(goiLeadDetail(lead({ horario: "manana" }))).toBe("Horario: Mañana");
    expect(goiLeadDetail(lead({ horario: undefined, nomina: "quizas" }))).toBe("Nómina: quizas");
    expect(goiLeadDetail(lead())).not.toContain("{");
  });

  it("goiLeadsCells no escribe las columnas de la clínica ni inventa ORIGEN", () => {
    const cells = goiLeadsCells(lead({ slug: "nueva" }), "2026-01-15T09:05:00.000Z");
    for (const name of CLINIC_COLUMNS) {
      expect(cells[name]).toBeUndefined();
    }
    // Madrid en enero es UTC+1, y la hora lleva dos dígitos.
    expect(cells["FECHA"]).toBe("15/01/2026 10:05");
    expect(cells["ORIGEN"]).toBe("nueva");
  });
});
