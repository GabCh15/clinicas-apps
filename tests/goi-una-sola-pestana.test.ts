/**
 * GOI · una sola pestaña de leads.
 *
 * El dueño lo pidió así: «Hay que limpiar el código de la forma en que se
 * enviaba anteriormente a leads, leads_prueba, leads_estetica, leads_implantes
 * etc, limpiar y hacer que todo llegue a LEADS». Este fichero fija las tres
 * cosas que no pueden volver atrás:
 *
 *   a) ningún camino del adaptador nombra una pestaña vieja;
 *   b) un slug retirado sigue siendo un alta válida (y cae en `LEADS`);
 *   c) si a la fila 1 le falta una columna se escribe el resto y se avisa.
 *
 * Todo corre contra el seam de fetch inyectado: ninguna prueba toca Google.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  GOI_LEADS_COLUMN_WARN_KEY,
  GOI_LEADS_HEADER,
  GOI_SHEET_TAB_LEADS,
  goiAdapter,
  resetGoiFetch,
  setGoiFetch,
} from "../functions/api/adapters/goi";
import type { FetchLike } from "../functions/api/adapters/sheets";
import type { LeadRow } from "../functions/api/adapters/base";
import { handleLeadRequest } from "../functions/api/lead";

const ROOT = join(__dirname, "..");
const ADAPTADOR = "functions/api/adapters/goi.ts";

/** Pestañas que la migración dejó congeladas: el adaptador no las nombra. */
const PESTANAS_VIEJAS = ["LEADS_IMPLANTES", "LEADS_ESTETICA", "LEADS NIÑOS", "LEADS_PRUEBA"];

function read(path: string): string {
  return readFileSync(join(ROOT, path), "utf8");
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
  body: unknown;
}

function columnIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/**
 * Sheets en memoria. Las pestañas viejas EXISTEN (siguen en la hoja como
 * respaldo congelado): si algún camino las escribiera, la prueba lo vería.
 */
function fakeSheets(header: string[] = [...GOI_LEADS_HEADER]) {
  const tabs: Record<string, FakeTab> = {
    [GOI_SHEET_TAB_LEADS]: { header, rows: [] },
    LEADS_IMPLANTES: { header: [...header], rows: [] },
    LEADS_ESTETICA: { header: [...header], rows: [] },
    "LEADS NIÑOS": { header: [...header], rows: [] },
    LEADS_PRUEBA: { header: [...header], rows: [] },
  };
  const calls: RecordedCall[] = [];
  const fetchFn: FetchLike = async (url, init) => {
    if (url === "https://oauth2.googleapis.com/token") {
      return Response.json({ access_token: "tok", expires_in: 3600 });
    }
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const decoded = decodeURIComponent(url);
    // Lectura del grid (`spreadsheets.get?includeGridData`): cabecera + filas en
    // UNA petición, que es la lectura con la que el adaptador calcula la fila
    // donde ancla la escritura.
    const gridRange = /[?&]ranges=([^&]+)/.exec(decoded)?.[1];
    if (decoded.includes("includeGridData") && gridRange) {
      const nombre = decodeURIComponent(gridRange).split("!")[0].replace(/^'|'$/g, "");
      const sheet = tabs[nombre];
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
    calls.push({ tab, range, method, append, body });

    const sheet = tabs[tab];
    if (!sheet) return new Response("not found", { status: 404 });
    if (append) {
      sheet.rows.push((body as { values: string[][] }).values[0]);
      return Response.json({ updates: { updatedRange: `'${tab}'!A${sheet.rows.length + 1}` } });
    }
    if (method === "PUT") {
      const fila = (body as { values: string[][] }).values[0];
      // El PUT de una fila ENTERA sobre `A{n}` es el alta anclada: se registra
      // como la escritura del alta (`append`). Un PUT de una celda suelta es una
      // corrección y un PUT sobre `A1:…1` sería la cabecera del dueño.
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
      return Response.json({
        values: [[sheet.header[index] ?? ""], ...sheet.rows.map((row) => [row[index] ?? ""])],
      });
    }
    return Response.json({ values: sheet.header.length > 0 ? [sheet.header] : [] });
  };
  return { calls, fetchFn, tabs };
}

function lead(over: Partial<LeadRow> = {}): LeadRow {
  return {
    clinic: "goi",
    nombre: "Lucía Fernández",
    telefono: "+34655123456",
    email: "lucia@example.com",
    horario: "tarde",
    consent: true,
    utms: { utm_source: "meta", utm_medium: "cpc" },
    ...over,
  };
}

const env = (sa: string) => ({ SHEET_ID_GOI: "13UH-myAJHopT89n3OiAMpcLqub9jFEOmvrCvoqciB5Q", GOOGLE_SA_JSON: sa });

afterEach(() => {
  resetGoiFetch();
  vi.restoreAllMocks();
});

describe("(a) ningún camino del adaptador nombra una pestaña vieja", () => {
  it.each(PESTANAS_VIEJAS)("goi.ts ya no menciona %s", (tab) => {
    expect(read(ADAPTADOR)).not.toContain(tab);
  });

  it("el destino declarado es LEADS y es el único tab del módulo", () => {
    const fuente = read(ADAPTADOR);
    expect(GOI_SHEET_TAB_LEADS).toBe("LEADS");
    // El nombre de pestaña se declara UNA vez; el resto del módulo usa la
    // constante, así que no puede quedar un literal suelto apuntando lejos.
    expect(fuente.match(/=\s*"LEADS"/g) ?? []).toHaveLength(1);
  });

  it.each(["implantes", "estetica", "peques", "alineadores", "navidad"])(
    "una alta con slug %s escribe sólo en LEADS",
    async (slug) => {
      const sa = await makeSaJson();
      const { calls, fetchFn } = fakeSheets();
      setGoiFetch(fetchFn);

      await goiAdapter.persistLead(lead({ slug }), env(sa));

      const escrituras = calls.filter((call) => call.append);
      expect(escrituras).toHaveLength(1);
      expect(escrituras[0].method).toBe("PUT");
      expect(escrituras[0].range).toMatch(/^A\d+:A[A-Z]+\d+$/);
      const tabsEscritos = [...new Set(escrituras.map((call) => call.tab))];
      expect(tabsEscritos).toEqual([GOI_SHEET_TAB_LEADS]);
    },
  );
});

describe("(b) un slug viejo no falla", () => {
  it.each(["implantes", "estetica", "peques", "vuelta-cole"])(
    "el slug retirado %s sigue dando de alta en LEADS",
    async (slug) => {
      const sa = await makeSaJson();
      const { calls, fetchFn, tabs } = fakeSheets();
      setGoiFetch(fetchFn);

      const res = await handleLeadRequest(
        {
          clinic: "goi",
          slug,
          nombre: "Lucía",
          telefono: "655123456",
          email: "",
          horario: "tarde",
          // /peques pide el peque en vez del horario: el slug viejo tiene que
          // seguir entrando con los mismos datos que pedía su landing.
          hijo: slug === "peques" ? "Leo, 7 años" : undefined,
          consent: true,
          utms: {},
        },
        env(sa),
        goiAdapter,
      );

      expect(res.status).toBe(200);
      // /peques conserva su redirección por edad (7 años → gracias de peques).
      expect(res.json).toEqual({
        ok: true,
        redirect: slug === "peques" ? "/gracias-peques" : "/gracias?lead_ok=1",
        lead_id: expect.stringMatching(/^goi-[0-9a-f]{16}$/),
      });
      expect(tabs[GOI_SHEET_TAB_LEADS].rows).toHaveLength(1);
      // Ninguna pestaña vieja recibe nada: siguen congeladas.
      for (const vieja of PESTANAS_VIEJAS) {
        expect(tabs[vieja].rows, vieja).toHaveLength(0);
      }
      const escrituras = calls.filter((call) => call.append);
      expect(escrituras).toHaveLength(1);
      // Escritura ANCLADA: un PUT sobre `A{n}:{últimaLetra}{n}`, no un append
      // (que en esta hoja colocaba la fila una columna a la derecha).
      expect(escrituras[0].method).toBe("PUT");
      expect(escrituras[0].range).toMatch(/^A\d+:A[A-Z]+\d+$/);
    },
  );
});

describe("(c) sin una columna en la fila 1: se escribe el resto y se avisa", () => {
  it("sin EMAIL: el alta entra completa menos esa celda, con su aviso", async () => {
    const sa = await makeSaJson();
    const { calls, fetchFn, tabs } = fakeSheets(GOI_LEADS_HEADER.filter((name) => name !== "EMAIL"));
    setGoiFetch(fetchFn);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const res = await handleLeadRequest(
      { clinic: "goi", slug: "implantes", nombre: "Lucía", telefono: "655123456", email: "lucia@example.com", horario: "tarde", consent: true, utms: {} },
      env(sa),
      goiAdapter,
    );

    // Nunca un 502 por una cabecera renombrada.
    expect(res.status).toBe(200);
    expect(tabs[GOI_SHEET_TAB_LEADS].rows).toHaveLength(1);
    const aviso = warn.mock.calls.find((args) => args[0] === GOI_LEADS_COLUMN_WARN_KEY);
    expect(aviso?.[1]).toEqual(["EMAIL"]);
    // Y el resto de la fila está escrito, no perdido.
    const fila = tabs[GOI_SHEET_TAB_LEADS].rows[0];
    expect(fila).toContain("Lucía");
    expect(calls.filter((call) => call.append)).toHaveLength(1);
  });

  it("con la cabecera completa no hay aviso de columnas", async () => {
    const sa = await makeSaJson();
    const { fetchFn } = fakeSheets();
    setGoiFetch(fetchFn);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await goiAdapter.persistLead(lead({ slug: "implantes" }), env(sa));

    expect(warn.mock.calls.some((args) => args[0] === GOI_LEADS_COLUMN_WARN_KEY)).toBe(false);
  });
});
