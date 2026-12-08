/**
 * S22 · Clic en un botón de WhatsApp: una fila por clic en la pestaña
 * `WHATSAPP` de la hoja de cada clínica.
 *
 * Decisión del dueño (2026-11-12): el aviso por correo se rechazó por coste
 * ("nos llena el rate limit de brevo"), así que el clic se registra en la hoja
 * de la clínica —igual que los leads— y NO sale ningún correo en este camino.
 *
 * Reglas que se comprueban aquí:
 * - Una fila por clic, en la pestaña que la app crea y mantiene (`WHATSAPP`),
 *   con las columnas FECHA, LANDING, SLUG y las cinco UTMs.
 * - S1/S2 (T1): el registro lleva DÓNDE — sitio del botón (`BOTON`), sección de
 *   la página (`SECCION`) y texto visible (`TEXTO`) — y se registran también los
 *   `<button>` que abren un diálogo y el envío automático desde el formulario.
 * - S3 (T2): las tres columnas nuevas van AL FINAL de la cabecera, sin reordenar
 *   las existentes, así que una pestaña vieja de 8 columnas sigue funcionando.
 * - FECHA en hora de Madrid (`dd/mm/yyyy HH:mm`, el mismo formato humano de las
 *   pestañas de campaña).
 * - Sin datos personales: no hay formulario, nada se inventa.
 * - Pestaña ausente → se crea con su cabecera; pestaña con otra cabecera → se
 *   alinea por nombre sin reordenar nada del dueño.
 * - Un fallo de Sheets (red, permisos) se registra y se responde igual: 200,
 *   sin lanzar y sin reintentar en bucle.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  WHATSAPP_CLICK_PATH,
  WHATSAPP_SHEET_HEADER,
  WHATSAPP_SHEET_TAB,
  clearWhatsAppClickSheetCache,
  handleWhatsAppClick,
} from "../functions/api/whatsapp-click";
import { clearAccessTokenCache } from "../functions/api/adapters/sheets";
import { KP_DENTAL_SHEET_ID_DEFAULT } from "../functions/api/adapters/kp-dental";
import { GOI_SHEET_ID_DEFAULT } from "../functions/api/adapters/goi";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

const SHEET_ID = "sheet-test";

/** Instante fijo: 12/11/2026 18:04 en Madrid (17:04 UTC). */
const CLICK_AT = new Date("2026-11-12T17:04:00Z");
const CLICK_DATE = "12/11/2026 18:04";

let ENV: Record<string, string>;

/**
 * Clave RSA real (el handler firma el JWT con `crypto.subtle`, igual que en
 * producción) para que el camino de Sheets sea el de verdad.
 */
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
  const b64 = Buffer.from(der).toString("base64");
  const pem = `-----BEGIN PRIVATE KEY-----\n${b64.match(/.{1,64}/g)!.join("\n")}\n-----END PRIVATE KEY-----\n`;
  return JSON.stringify({ client_email: "test@proj.iam.gserviceaccount.com", private_key: pem });
}

/* -------------------------------------------------------------------------- *
 * Hoja en memoria: token, metadatos del libro, addSheet, fila 1 y append.
 * Nada de red: cualquier URL inesperada (p. ej. Brevo) se registra y falla.
 * ------------------------------------------------------------------------ */

interface FakeTab {
  header: string[];
  /** Filas desde la fila 2. */
  rows: string[][];
}

type CallKind =
  | "token"
  | "metadata"
  | "batch-update"
  | "header-read"
  | "header-write"
  | "append"
  | "unknown";

interface SheetCall {
  kind: CallKind;
  method: string;
  url: string;
  tab?: string;
  range?: string;
  body?: unknown;
}

function splitRange(raw: string): { tab: string; range: string } {
  const match = /^'?(.+?)'?!(.*)$/.exec(raw);
  if (match) return { tab: match[1], range: match[2] };
  // Append al tab entero (sin `!`): el nombre puede venir entre comillas.
  return { tab: raw.replace(/^'|'$/g, ""), range: "" };
}

function fakeSheets(initial: Record<string, FakeTab> = {}) {
  const tabs = new Map<string, FakeTab>(
    Object.entries(initial).map(([title, tab]) => [
      title,
      { header: [...tab.header], rows: tab.rows.map((row) => [...row]) },
    ]),
  );
  const calls: SheetCall[] = [];

  const fetchFn = async (input: string, init: RequestInit = {}): Promise<Response> => {
    const url = String(input);
    const method = (init.method ?? "GET").toUpperCase();
    if (url === "https://oauth2.googleapis.com/token") {
      calls.push({ kind: "token", method, url });
      return Response.json({ access_token: "tok-test", expires_in: 3600 });
    }
    const decoded = decodeURIComponent(url);

    if (decoded.startsWith("https://sheets.googleapis.com/")) {
      // Metadatos del libro: sólo títulos de pestaña.
      if (method === "GET" && decoded.includes("?fields=")) {
        calls.push({ kind: "metadata", method, url: decoded });
        return Response.json({
          sheets: [...tabs.keys()].map((title) => ({ properties: { title } })),
        });
      }
      if (method === "POST" && decoded.endsWith(":batchUpdate")) {
        const body = JSON.parse(String(init.body)) as {
          requests: Array<{ addSheet?: { properties?: { title?: string } } }>;
        };
        calls.push({ kind: "batch-update", method, url: decoded, body });
        for (const request of body.requests) {
          const title = request.addSheet?.properties?.title;
          if (!title) return new Response("bad request", { status: 400 });
          if (tabs.has(title)) return new Response("already exists", { status: 400 });
          tabs.set(title, { header: [], rows: [] });
        }
        return Response.json({ spreadsheetId: SHEET_ID, replies: [] });
      }
      if (decoded.includes("/values/")) {
        const afterValues = decoded.slice(decoded.indexOf("/values/") + "/values/".length);
        const isAppend = afterValues.includes(":append");
        const rawRange = isAppend
          ? afterValues.slice(0, afterValues.indexOf(":append"))
          : afterValues.split("?")[0];
        const { tab, range } = splitRange(rawRange);
        const sheet = tabs.get(tab);
        if (isAppend) {
          const body = JSON.parse(String(init.body)) as { values: string[][] };
          calls.push({ kind: "append", method, url: decoded, tab, range, body });
          if (!sheet) return new Response("not found", { status: 404 });
          sheet.rows.push([...body.values[0]]);
          return Response.json({
            updates: { updatedRange: `'${tab}'!A${sheet.rows.length + 1}` },
          });
        }
        if (method === "GET") {
          calls.push({ kind: "header-read", method, url: decoded, tab, range });
          if (!sheet) return new Response("not found", { status: 404 });
          return Response.json(sheet.header.length > 0 ? { values: [sheet.header] } : {});
        }
        const body = JSON.parse(String(init.body)) as { values: string[][] };
        calls.push({ kind: "header-write", method, url: decoded, tab, range, body });
        if (!sheet) return new Response("not found", { status: 404 });
        sheet.header = [...body.values[0]];
        return Response.json({});
      }
    }

    calls.push({ kind: "unknown", method, url: decoded });
    return new Response("unexpected fetch", { status: 400 });
  };

  return { tabs, calls, fetchFn: fetchFn as unknown as typeof fetch };
}

/** Sheets caído: token OK y cualquier llamada a la API responde `status`. */
function failingSheets(status = 500) {
  const calls: string[] = [];
  const fetchFn = async (input: string, init: RequestInit = {}) => {
    const url = String(input);
    calls.push(url);
    if (url === "https://oauth2.googleapis.com/token") {
      return Response.json({ access_token: "tok-test", expires_in: 3600 });
    }
    return new Response(`boom ${init.method ?? "GET"}`, { status });
  };
  return { calls, fetchFn: fetchFn as unknown as typeof fetch };
}

function clickRequest(body: unknown, init: RequestInit = {}): Request {
  return new Request(`https://jornada.example.com${WHATSAPP_CLICK_PATH}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
    ...init,
  });
}

const goiClick = {
  clinic: "goi",
  slug: "implantes",
  landing: "/implantes?utm_source=meta",
  boton: "hero",
  seccion: "hero-implantes",
  texto: "Pedir cita por WhatsApp",
  utms: {
    utm_source: "meta",
    utm_medium: "paid_social",
    utm_campaign: "noviembre",
    utm_content: "video-a",
    utm_term: "implantes-coruna",
  },
};

/** Cabecera anterior a S3: 8 columnas, sin BOTON/SECCION/TEXTO. */
const OLD_HEADER = [
  "FECHA",
  "LANDING",
  "SLUG",
  "UTM_SOURCE",
  "UTM_MEDIUM",
  "UTM_CAMPAIGN",
  "UTM_CONTENT",
  "UTM_TERM",
];

const GOI_ROW = [
  CLICK_DATE,
  "/implantes?utm_source=meta",
  "implantes",
  "meta",
  "paid_social",
  "noviembre",
  "video-a",
  "implantes-coruna",
  "hero",
  "hero-implantes",
  "Pedir cita por WhatsApp",
];

let warn: ReturnType<typeof vi.spyOn>;

beforeAll(async () => {
  ENV = {
    SHEET_ID_GOI: SHEET_ID,
    GOOGLE_SA_JSON: await makeSaJson(),
    // Restos del camino viejo: si algo intentara mandar correo, el fake lo
    // registra como llamada inesperada y el test falla.
    BREVO_API_KEY: "brevo_test_key",
  };
});

beforeEach(() => {
  // Cachés de módulo (token de Google y pestañas conocidas): aislamiento total.
  clearAccessTokenCache();
  clearWhatsAppClickSheetCache();
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  warn.mockRestore();
  clearAccessTokenCache();
  clearWhatsAppClickSheetCache();
});

function warnedWith(fragment: string): boolean {
  return warn.mock.calls.some((call) => call.some((arg) => String(arg).includes(fragment)));
}

describe("S22 · una fila por clic en la pestaña WHATSAPP de la clínica", () => {
  it("crea la pestaña si falta, con su cabecera, y escribe una fila por clic", async () => {
    const sheet = fakeSheets();
    const res = await handleWhatsAppClick(clickRequest(goiClick), ENV, {
      fetchFn: sheet.fetchFn,
      now: CLICK_AT,
    });

    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, recorded: true });

    const tab = sheet.tabs.get(WHATSAPP_SHEET_TAB);
    expect(tab).toBeDefined();
    expect(tab!.header).toEqual([...WHATSAPP_SHEET_HEADER]);
    expect(tab!.rows).toEqual([GOI_ROW]);
    // La pestaña se crea con addSheet (nunca se toca ninguna pestaña del dueño).
    const created = sheet.calls.filter((call) => call.kind === "batch-update");
    expect(created).toHaveLength(1);
    expect(JSON.stringify(created[0].body)).toContain(WHATSAPP_SHEET_TAB);
    // Un solo append por clic.
    expect(sheet.calls.filter((call) => call.kind === "append")).toHaveLength(1);
    // Nada de correo en este camino.
    expect(sheet.calls.filter((call) => call.kind === "unknown")).toEqual([]);
    expect(sheet.calls.some((call) => call.url.includes("brevo"))).toBe(false);
  });

  it("un segundo clic escribe otra fila (sin freno de un minuto)", async () => {
    const sheet = fakeSheets();
    const first = await handleWhatsAppClick(clickRequest(goiClick), ENV, {
      fetchFn: sheet.fetchFn,
      now: CLICK_AT,
    });
    const second = await handleWhatsAppClick(clickRequest(goiClick), ENV, {
      fetchFn: sheet.fetchFn,
      now: new Date(CLICK_AT.getTime() + 5_000),
    });

    expect(first.json).toEqual({ ok: true, recorded: true });
    expect(second.json).toEqual({ ok: true, recorded: true });
    const tab = sheet.tabs.get(WHATSAPP_SHEET_TAB)!;
    expect(tab.rows).toHaveLength(2);
    expect(tab.rows[0]).toEqual(GOI_ROW);
    // Cada clic es su propia escritura: dos append, no uno agrupado.
    expect(sheet.calls.filter((call) => call.kind === "append")).toHaveLength(2);
  });

  it("si la pestaña ya existe se alinea por NOMBRE y no se reordena la del dueño", async () => {
    const ownerHeader = [
      "SLUG",
      "FECHA",
      "NOTAS DEL DUEÑO",
      "LANDING",
      "UTM_SOURCE",
      "UTM_MEDIUM",
      "UTM_CAMPAIGN",
      "UTM_CONTENT",
      "UTM_TERM",
    ];
    const sheet = fakeSheets({
      [WHATSAPP_SHEET_TAB]: { header: ownerHeader, rows: [["viejo", "01/01/2026 09:00", "hola"]] },
    });

    const res = await handleWhatsAppClick(clickRequest(goiClick), ENV, {
      fetchFn: sheet.fetchFn,
      now: CLICK_AT,
    });

    expect(res.json).toEqual({ ok: true, recorded: true });
    const tab = sheet.tabs.get(WHATSAPP_SHEET_TAB)!;
    // Lo del dueño no se reordena: lo que falta (las tres de S3) se agrega al final.
    expect(tab.header).toEqual([...ownerHeader, "BOTON", "SECCION", "TEXTO"]);
    const writes = sheet.calls.filter((call) => call.kind === "header-write");
    expect(writes).toHaveLength(1);
    expect((writes[0].body as { values: string[][] }).values[0]).toEqual([
      ...ownerHeader,
      "BOTON",
      "SECCION",
      "TEXTO",
    ]);
    // La fila vieja queda intacta y la nueva entra bajo su nombre.
    expect(tab.rows[0]).toEqual(["viejo", "01/01/2026 09:00", "hola"]);
    expect(tab.rows[1]).toEqual([
      "implantes",
      CLICK_DATE,
      "",
      "/implantes?utm_source=meta",
      "meta",
      "paid_social",
      "noviembre",
      "video-a",
      "implantes-coruna",
      "hero",
      "hero-implantes",
      "Pedir cita por WhatsApp",
    ]);
    // Una sola escritura de datos; de la fila 1 sólo se añaden las que faltaban.
    expect(sheet.calls.filter((call) => call.kind === "append")).toHaveLength(1);
  });

  it("si la pestaña existe con una cabecera parcial, agrega las columnas que faltan al final", async () => {
    // Pestaña creada a mano por el dueño con sólo dos columnas: la app no
    // reordena lo que ya hay, suma sus columnas al final y escribe la fila.
    const sheet = fakeSheets({
      [WHATSAPP_SHEET_TAB]: { header: ["FECHA", "LANDING"], rows: [["01/01/2026 09:00", "/vieja"]] },
    });

    const res = await handleWhatsAppClick(clickRequest(goiClick), ENV, {
      fetchFn: sheet.fetchFn,
      now: CLICK_AT,
    });

    expect(res.json).toEqual({ ok: true, recorded: true });
    const tab = sheet.tabs.get(WHATSAPP_SHEET_TAB)!;
    // Lo del dueño conserva su orden; lo que faltaba se agrega al final.
    expect(tab.header).toEqual([...OLD_HEADER, "BOTON", "SECCION", "TEXTO"]);
    expect(tab.rows[0]).toEqual(["01/01/2026 09:00", "/vieja"]);
    expect(tab.rows[1]).toEqual(GOI_ROW);
  });

  it("no guarda datos personales: no hay formulario y nada se inventa", async () => {
    // Un payload con datos personales (que el componente nunca manda) no debe
    // filtrarlos a la hoja: el contrato son las columnas del clic.
    const sheet = fakeSheets();
    await handleWhatsAppClick(
      clickRequest({
        ...goiClick,
        nombre: "Lucía Gil",
        telefono: "612345678",
        email: "lucia@example.com",
        ip: "10.9.0.1",
      }),
      ENV,
      { fetchFn: sheet.fetchFn, now: CLICK_AT },
    );

    const row = sheet.tabs.get(WHATSAPP_SHEET_TAB)!.rows[0];
    expect(row).toHaveLength(WHATSAPP_SHEET_HEADER.length);
    expect(row).toEqual(GOI_ROW);
    expect(row.join(" ")).not.toContain("Lucía");
    expect(row.join(" ")).not.toContain("612345678");
    expect(row.join(" ")).not.toContain("lucia@example.com");
    expect(row.join(" ")).not.toContain("10.9.0.1");
  });

  it("clínica desconocida: 200 { ok: false }, sin tocar ninguna hoja y con rastro", async () => {
    const sheet = fakeSheets();
    const res = await handleWhatsAppClick(
      clickRequest({ clinic: "clinica-inventada", slug: "landing" }),
      ENV,
      { fetchFn: sheet.fetchFn },
    );

    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: false, error: "unknown_clinic" });
    expect(sheet.calls).toEqual([]);
    expect(warnedWith("whatsapp_click_rejected:unknown_clinic")).toBe(true);
  });

  it("un fallo de Sheets no lanza, responde 200 y deja rastro (sin reintentar)", async () => {
    const failing = failingSheets(500);
    const res = await handleWhatsAppClick(clickRequest(goiClick), ENV, {
      fetchFn: failing.fetchFn,
      now: CLICK_AT,
    });

    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, recorded: false });
    expect(warnedWith("whatsapp_click_sheet_error:goi:implantes")).toBe(true);
    // Un fallo de red no entra en bucle: token + UNA llamada a Sheets.
    expect(failing.calls.filter((url) => !url.includes("oauth2.googleapis.com"))).toHaveLength(1);
  });

  it("con SHEET_ID_<CLINICA> presente escribe en ESA hoja, no en la de por defecto", async () => {
    const sheet = fakeSheets();
    const res = await handleWhatsAppClick(clickRequest(goiClick), {
      ...ENV,
      SHEET_ID_GOI: "hoja-clic-explicita",
    }, {
      fetchFn: sheet.fetchFn,
      now: CLICK_AT,
    });

    expect(res.json).toEqual({ ok: true, recorded: true });
    const metadata = sheet.calls.filter((call) => call.kind === "metadata");
    expect(metadata).toHaveLength(1);
    expect(metadata[0].url).toContain("hoja-clic-explicita");
    expect(metadata[0].url).not.toContain(GOI_SHEET_ID_DEFAULT);
  });

  it("sin SHEET_ID_<CLINICA> usa el id por defecto y REGISTRA el clic", async () => {
    // El fallo de producción: sin la variable el endpoint no sabía a qué hoja
    // escribir y todos los clics quedaban en `recorded:false`.
    const sheet = fakeSheets();
    const res = await handleWhatsAppClick(
      clickRequest({ clinic: "kp-dental", slug: "moratalaz", landing: "/moratalaz" }),
      { GOOGLE_SA_JSON: ENV.GOOGLE_SA_JSON },
      { fetchFn: sheet.fetchFn, now: CLICK_AT },
    );

    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, recorded: true });
    // La escritura va a la hoja por defecto de KP, la misma de su adaptador.
    const metadata = sheet.calls.filter((call) => call.kind === "metadata");
    expect(metadata).toHaveLength(1);
    expect(metadata[0].url).toContain(KP_DENTAL_SHEET_ID_DEFAULT);
    expect(sheet.calls.filter((call) => call.kind === "append")).toHaveLength(1);
    expect(sheet.tabs.get(WHATSAPP_SHEET_TAB)!.rows).toHaveLength(1);
    expect(warnedWith("whatsapp_click_sheet_skipped_missing_sheet_id")).toBe(false);
  });

  it("una clínica sin id conocido ni variable no rompe: 200, sin escritura y con rastro", async () => {
    // `template` es una clínica permitida sin adaptador con hoja: no se inventa
    // un id (el mismo contrato de antes para lo que de verdad no tiene hoja).
    const sheet = fakeSheets();
    const res = await handleWhatsAppClick(
      clickRequest({ clinic: "template", slug: "landing" }),
      ENV,
      { fetchFn: sheet.fetchFn },
    );

    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, recorded: false });
    expect(sheet.calls).toEqual([]);
    expect(warnedWith("whatsapp_click_sheet_skipped_missing_sheet_id:template")).toBe(true);
  });

  it("SHEETS_MOCK=1 (dev/e2e): no toca Google y lo registra", async () => {
    const sheet = fakeSheets();
    const res = await handleWhatsAppClick(clickRequest(goiClick), { ...ENV, SHEETS_MOCK: "1" }, {
      fetchFn: sheet.fetchFn,
    });

    expect(res.json).toEqual({ ok: true, recorded: false });
    expect(sheet.calls).toEqual([]);
    expect(warnedWith("whatsapp_click_sheet_skipped_mock:goi:implantes")).toBe(true);
  });

  it("resuelve la hoja por SHEET_ID_<CLINICA> de la clínica del clic", async () => {
    const sheet = fakeSheets();
    await handleWhatsAppClick(
      clickRequest({ clinic: "goi", slug: "estetica", landing: "/estetica" }),
      ENV,
      { fetchFn: sheet.fetchFn, now: CLICK_AT },
    );

    expect(sheet.calls[0].url).toContain("oauth2.googleapis.com/token");
    expect(sheet.tabs.get(WHATSAPP_SHEET_TAB)!.rows).toEqual([
      [CLICK_DATE, "/estetica", "estetica", "", "", "", "", "", "sin-declarar", "", ""],
    ]);
    // Sólo se consulta la hoja de la clínica del clic.
    expect(sheet.calls.filter((call) => call.kind === "metadata")).toHaveLength(1);
  });

  it("FECHA va en hora de Madrid, mismo formato humano que las pestañas de campaña", async () => {
    const sheet = fakeSheets();
    await handleWhatsAppClick(clickRequest(goiClick), ENV, {
      fetchFn: sheet.fetchFn,
      // 23:30 UTC = 00:30 del día siguiente en Madrid (verano/invierno aparte).
      now: new Date("2026-11-12T23:30:00Z"),
    });

    expect(sheet.tabs.get(WHATSAPP_SHEET_TAB)!.rows[0][0]).toBe("13/11/2026 00:30");
  });
});

describe("S22 · endpoint: contrato de entrada", () => {
  it("cuerpo inválido o vacío: 200 { ok: false }, sin escribir y con rastro", async () => {
    const sheet = fakeSheets();
    const broken = await handleWhatsAppClick(clickRequest("{esto no es json"), ENV, {
      fetchFn: sheet.fetchFn,
    });
    const empty = await handleWhatsAppClick(clickRequest(""), ENV, { fetchFn: sheet.fetchFn });

    expect(broken.status).toBe(200);
    expect(broken.json).toEqual({ ok: false, error: "invalid_body" });
    expect(empty.status).toBe(200);
    expect(empty.json).toEqual({ ok: false, error: "invalid_body" });
    expect(sheet.calls).toEqual([]);
    expect(warnedWith("whatsapp_click_rejected:invalid_body")).toBe(true);
  });

  it("acepta el POST de un beacon (cuerpo text/plain con JSON)", async () => {
    const sheet = fakeSheets();
    const res = await handleWhatsAppClick(
      clickRequest(JSON.stringify({ clinic: "goi", slug: "peques", landing: "/peques" }), {
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
      }),
      ENV,
      { fetchFn: sheet.fetchFn, now: CLICK_AT },
    );

    expect(res.json).toEqual({ ok: true, recorded: true });
    expect(sheet.tabs.get(WHATSAPP_SHEET_TAB)!.rows).toHaveLength(1);
  });
});

describe("S3 · columnas BOTON, SECCION y TEXTO al final de la cabecera", () => {
  it("conserva las 8 columnas de siempre y añade las tres al final", () => {
    expect([...WHATSAPP_SHEET_HEADER]).toEqual([...OLD_HEADER, "BOTON", "SECCION", "TEXTO"]);
  });

  it("la fila lleva sitio, sección y texto, en ese orden, al final", async () => {
    const sheet = fakeSheets();
    await handleWhatsAppClick(clickRequest(goiClick), ENV, {
      fetchFn: sheet.fetchFn,
      now: CLICK_AT,
    });

    const row = sheet.tabs.get(WHATSAPP_SHEET_TAB)!.rows[0];
    expect(row).toEqual(GOI_ROW);
    expect(row.slice(-3)).toEqual(["hero", "hero-implantes", "Pedir cita por WhatsApp"]);
  });

  it("una pestaña vieja de 8 columnas sigue escribiendo bien y suma las tres al final", async () => {
    const oldRow = ["01/01/2026 09:00", "/vieja", "vieja", "", "", "", "", ""];
    const sheet = fakeSheets({
      [WHATSAPP_SHEET_TAB]: { header: [...OLD_HEADER], rows: [[...oldRow]] },
    });

    const res = await handleWhatsAppClick(clickRequest(goiClick), ENV, {
      fetchFn: sheet.fetchFn,
      now: CLICK_AT,
    });

    expect(res.json).toEqual({ ok: true, recorded: true });
    const tab = sheet.tabs.get(WHATSAPP_SHEET_TAB)!;
    // Las 8 de siempre conservan su sitio; las nuevas caen al final.
    expect(tab.header).toEqual([...OLD_HEADER, "BOTON", "SECCION", "TEXTO"]);
    // La fila vieja no se toca.
    expect(tab.rows[0]).toEqual(oldRow);
    // La nueva entra bajo su nombre (las tres últimas son las nuevas).
    expect(tab.rows[1]).toEqual(GOI_ROW);
    // La fila 1 sólo se reescribe para añadir las columnas que faltaban.
    const writes = sheet.calls.filter((call) => call.kind === "header-write");
    expect(writes).toHaveLength(1);
    expect((writes[0].body as { values: string[][] }).values[0]).toEqual([
      ...OLD_HEADER,
      "BOTON",
      "SECCION",
      "TEXTO",
    ]);
  });

  it("sin sitio declarado escribe 'sin-declarar', nunca vacío", async () => {
    const sheet = fakeSheets();
    await handleWhatsAppClick(
      clickRequest({ clinic: "goi", slug: "peques", landing: "/peques" }),
      ENV,
      { fetchFn: sheet.fetchFn, now: CLICK_AT },
    );

    expect(sheet.tabs.get(WHATSAPP_SHEET_TAB)!.rows[0].slice(-3)).toEqual([
      "sin-declarar",
      "",
      "",
    ]);
  });

  it("sanea sitio, sección y texto: ni saltos de línea ni campos sin tope", async () => {
    const sheet = fakeSheets();
    await handleWhatsAppClick(
      clickRequest({
        ...goiClick,
        boton: "hero\ndialogo",
        seccion: "x".repeat(500),
        texto: "Pedir\tcita",
      }),
      ENV,
      { fetchFn: sheet.fetchFn, now: CLICK_AT },
    );

    const [boton, seccion, texto] = sheet.tabs.get(WHATSAPP_SHEET_TAB)!.rows[0].slice(-3);
    expect(boton).toBe("hero dialogo");
    expect(seccion.length).toBeLessThanOrEqual(300);
    expect(texto).toBe("Pedir cita");
  });
});

/* -------------------------------------------------------------------------- *
 * DOM mínimo en memoria para ejecutar el script inline del componente.
 * El repo no trae jsdom y no se añaden dependencias: el componente sólo usa
 * unas pocas APIs del DOM, que aquí se replican (captura de eventos incluida).
 * ------------------------------------------------------------------------ */

type Attrs = Record<string, string>;

function matchesSelector(node: FakeElement, selector: string): boolean {
  return selector.split(",").some((raw) => {
    const part = raw.trim();
    if (!part) return false;
    const attr = /^\[([a-z0-9_-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]$/i.exec(part);
    if (attr) {
      const name = attr[1];
      if (!node.hasAttribute(name)) return false;
      const expected = attr[2] ?? attr[3] ?? attr[4];
      return expected === undefined ? true : node.getAttribute(name) === expected;
    }
    if (part.startsWith("#")) return node.getAttribute("id") === part.slice(1);
    if (part.startsWith(".")) {
      return (node.getAttribute("class") ?? "").split(/\s+/).includes(part.slice(1));
    }
    return node.tagName === part.toUpperCase();
  });
}

class FakeElement {
  readonly tagName: string;
  private readonly attrs = new Map<string, string>();
  readonly childNodes: FakeElement[] = [];
  parentElement: FakeElement | null = null;
  text = "";
  value = "";

  constructor(tagName: string, attrs: Attrs = {}) {
    this.tagName = tagName.toUpperCase();
    for (const [name, value] of Object.entries(attrs)) this.attrs.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attrs.has(name) ? this.attrs.get(name)! : null;
  }

  hasAttribute(name: string): boolean {
    return this.attrs.has(name);
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, String(value));
  }

  get textContent(): string {
    return [this.text, ...this.childNodes.map((child) => child.textContent)]
      .filter((part) => part.length > 0)
      .join(" ");
  }

  append(...children: FakeElement[]): this {
    for (const child of children) {
      child.parentElement = this;
      this.childNodes.push(child);
    }
    return this;
  }

  closest(selector: string): FakeElement | null {
    let node: FakeElement | null = this;
    while (node) {
      if (matchesSelector(node, selector)) return node;
      node = node.parentElement;
    }
    return null;
  }

  querySelectorAll(selector: string): FakeElement[] {
    const out: FakeElement[] = [];
    const walk = (node: FakeElement) => {
      for (const child of node.childNodes) {
        if (matchesSelector(child, selector)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

function el(tag: string, attrs: Attrs = {}, ...children: Array<FakeElement | string>): FakeElement {
  const node = new FakeElement(tag, attrs);
  for (const child of children) {
    if (typeof child === "string") node.text = node.text ? `${node.text} ${child}` : child;
    else node.append(child);
  }
  return node;
}

interface MountTrackingArgs {
  root: FakeElement;
  pathname?: string;
  search?: string;
  referrer?: string;
}

/** Cuerpos JSON que el componente ha enviado con `sendBeacon`. */
async function payloadsOf(beacons: Blob[]): Promise<Array<Record<string, unknown>>> {
  return Promise.all(beacons.map(async (blob) => JSON.parse(await blob.text())));
}

function mountTracking(args: MountTrackingArgs) {
  const listeners: Array<{ type: string; fn: (event: unknown) => void }> = [];
  const beacons: Blob[] = [];
  const doc = {
    documentElement: args.root,
    referrer: args.referrer ?? "",
    addEventListener(type: string, fn: (event: unknown) => void) {
      listeners.push({ type, fn });
    },
    getElementById(id: string) {
      return args.root.querySelector(`[id="${id}"]`);
    },
  };
  const win = {
    __waClickTracked: false,
    location: { pathname: args.pathname ?? "/implantes", search: args.search ?? "" },
    getComputedStyle(node: FakeElement) {
      return { position: node.getAttribute("data-test-position") ?? "static" };
    },
  };
  const nav = {
    sendBeacon(_url: string, blob: Blob) {
      beacons.push(blob);
      return true;
    },
  };

  const component = read("src/components/WhatsAppTracking.astro");
  const inline = /<script[^>]*is:inline[^>]*>([\s\S]*?)<\/script>/.exec(component)?.[1];
  if (!inline) throw new Error("el componente no trae un <script is:inline>");
  new Function("window", "document", "navigator", inline)(win, doc, nav);

  return {
    beacons,
    listeners,
    /**
     * `extra` deja mirar lo que el componente hace CON el evento (si lo cancela
     * o lo corta). Los listeners que el componente registra se despachan con la
     * misma forma que antes: sin `extra`, el evento es `{ type, target }`.
     */
    dispatch(type: "click" | "submit", target: FakeElement, extra: Record<string, unknown> = {}) {
      for (const listener of listeners) {
        if (listener.type === type) listener.fn({ type, target, ...extra });
      }
    },
  };
}

/** Simula un clic y devuelve los payloads enviados (uno por beacon). */
async function clickPayloads(
  root: FakeElement,
  target: FakeElement,
  opts: Omit<MountTrackingArgs, "root"> = {},
): Promise<Array<Record<string, unknown>>> {
  const mounted = mountTracking({ root, ...opts });
  mounted.dispatch("click", target);
  return payloadsOf(mounted.beacons);
}

async function submitPayloads(
  root: FakeElement,
  form: FakeElement,
  opts: Omit<MountTrackingArgs, "root"> = {},
): Promise<Array<Record<string, unknown>>> {
  const mounted = mountTracking({ root, ...opts });
  mounted.dispatch("submit", form);
  return payloadsOf(mounted.beacons);
}

describe("T1 · el clic viaja con su sitio, su sección y su texto", () => {
  it("una ancla de WhatsApp con data-wa manda boton, seccion y texto", async () => {
    const link = el("a", { href: "https://wa.me/34600111222?text=hola", "data-wa": "hero" }, "Pedir cita");
    const root = el(
      "html",
      { "data-clinic": "goi" },
      el("main", {}, el("section", { id: "portada" }, link)),
    );

    const [payload] = await clickPayloads(root, link);

    expect(payload).toMatchObject({
      clinic: "goi",
      slug: "implantes",
      boton: "hero",
      seccion: "portada",
      texto: "Pedir cita",
    });
  });

  it("un <button data-wa> (diálogo) también se registra", async () => {
    const button = el("button", { type: "button", "data-wa": "dialogo" }, "Elegir sede");
    const root = el("html", {}, el("main", {}, el("section", { id: "sedes" }, button)));

    const [payload] = await clickPayloads(root, button, { pathname: "/av-asturias" });

    expect(payload).toMatchObject({
      slug: "av-asturias",
      boton: "dialogo",
      seccion: "sedes",
      texto: "Elegir sede",
    });
  });

  it("el botón que HOY abre el diálogo de sedes (sin data-wa) también se registra", async () => {
    // Antes de T3 el botón no declara sitio: se reconoce por `aria-controls`
    // apuntando a un diálogo que contiene enlaces de WhatsApp, y el sitio se
    // deduce del DOM.
    const dialog = el(
      "dialog",
      { id: "kp-whatsapp-selector" },
      el("a", { href: "https://wa.me/34618534177" }, "Moratalaz"),
    );
    const button = el(
      "button",
      { type: "button", "aria-haspopup": "dialog", "aria-controls": "kp-whatsapp-selector" },
      "Escribir por WhatsApp",
    );
    const root = el(
      "html",
      {},
      el("main", {}, el("section", { id: "gracias" }, button)),
      dialog,
    );

    const [payload] = await clickPayloads(root, button, { pathname: "/gracias" });

    expect(payload).toMatchObject({
      boton: "dialogo",
      seccion: "gracias",
      texto: "Escribir por WhatsApp",
    });
  });

  it("sin data-wa el sitio se deduce y sale 'sin-declarar', nunca vacío", async () => {
    const bare = el("a", { href: "https://wa.me/34600111222" }, "WhatsApp");
    const empty = el("a", { href: "https://api.whatsapp.com/send?phone=34600111222", "data-wa": "" }, "Otro");
    const root = el("html", {}, el("main", {}, el("div", {}, bare, empty)));

    const [barePayload] = await clickPayloads(root, bare);
    const [emptyDeclared] = await clickPayloads(root, empty);

    expect(barePayload.boton).toBe("sin-declarar");
    expect(emptyDeclared.boton).toBe("sin-declarar");
  });

  it("la sección se deduce del id o, si no lo hay, del título cercano", async () => {
    const link = el("a", { href: "https://wa.me/34600111222", "data-wa": "contacto" }, "Escríbenos");
    const root = el("html", {}, el("main", {}, el("section", {}, el("h2", {}, "Contacto"), link)));

    const [payload] = await clickPayloads(root, link);

    expect(payload.seccion).toBe("Contacto");
  });

  it("si el botón no tiene texto visible usa su nombre accesible (aria-label)", async () => {
    const link = el(
      "a",
      { href: "https://wa.me/34600111222", "data-wa": "flotante", "aria-label": "Hablar por WhatsApp" },
    );
    const root = el("html", {}, el("main", {}, el("div", {}, link)));

    const [payload] = await clickPayloads(root, link);

    expect(payload.texto).toBe("Hablar por WhatsApp");
  });

  it("un enlace que no es de WhatsApp sigue sin registrarse", async () => {
    const link = el("a", { href: "tel:+34600111222" }, "Llamar");
    const root = el("html", {}, el("main", {}, link));

    expect(await clickPayloads(root, link)).toEqual([]);
  });

  it("el envío automático del formulario se registra como 'formulario'", async () => {
    const submit = el("button", { type: "submit" }, "Enviar");
    const form = el(
      "form",
      { "data-empty-submit-whatsapp": "https://wa.me/34600111222" },
      el("input", { name: "nombre" }),
      el("input", { name: "telefono" }),
      el("input", { name: "email" }),
      submit,
    );
    const root = el("html", { "data-clinic": "barbara-lizaur" }, el("main", {}, el("section", { id: "lead" }, form)));

    const [payload] = await submitPayloads(root, form);

    expect(payload).toMatchObject({
      clinic: "barbara-lizaur",
      boton: "formulario",
      seccion: "lead",
      texto: "Enviar",
    });
  });

  it("un formulario con datos de contacto no es el envío automático: sin registro", async () => {
    const form = el(
      "form",
      { "data-empty-submit-whatsapp": "https://wa.me/34600111222" },
      el("input", { name: "nombre" }),
      el("input", { name: "telefono" }),
      el("input", { name: "email" }),
    );
    form.querySelector('[name="nombre"]')!.value = "Lucía";
    const root = el("html", {}, el("main", {}, form));

    expect(await submitPayloads(root, form)).toEqual([]);
  });

  it("un formulario sin envío automático a WhatsApp no registra nada", async () => {
    const form = el("form", {}, el("input", { name: "nombre" }));
    const root = el("html", {}, el("main", {}, form));

    expect(await submitPayloads(root, form)).toEqual([]);
  });

  it("el clic en el submit de un formulario normal no se bloquea ni se registra", async () => {
    // El formulario de Trinidad (`VueltaColeForm`) es un `<form action="/api/lead">`
    // con `<input type="submit">`, no un botón de WhatsApp: su envío lo resuelve
    // su propio script. El tracking escucha en captura sobre DOCUMENTO, así que
    // el clic pasa por él; si lo cancelara o lo cortara, el envío no saldría y
    // el clic «no llegaría al botón».
    const submit = el("input", { type: "submit", value: "Solicitar revisión gratuita" });
    const form = el("form", { action: "/api/lead", "data-tf-lead": "" }, submit);
    const root = el("html", {}, el("main", {}, el("section", { id: "formulario" }, form)));
    const montado = mountTracking({ root });
    const cancelado: string[] = [];

    montado.dispatch("click", submit, {
      preventDefault: () => cancelado.push("preventDefault"),
      stopPropagation: () => cancelado.push("stopPropagation"),
      stopImmediatePropagation: () => cancelado.push("stopImmediatePropagation"),
    });

    expect(cancelado).toEqual([]);
    expect(await payloadsOf(montado.beacons)).toEqual([]);
  });

  it("el listener de submit del componente se identifica para el arnés de smoke", () => {
    // El arnés da por «vinculado» un formulario cuando ve un listener de
    // `submit` en documento y captura (`smoke/arnes.mjs`). Éste no es el del
    // formulario: si contara, el arnés diría «vinculado» sin que el script del
    // formulario hubiera enganchado. Por eso lleva su marca.
    const root = el("html", {}, el("main", {}, el("a", { href: "https://wa.me/34600111222" }, "WhatsApp")));
    const montado = mountTracking({ root });
    const submits = montado.listeners.filter((listener) => listener.type === "submit");

    expect(submits).toHaveLength(1);
    expect((submits[0].fn as unknown as { __waTracking?: boolean }).__waTracking).toBe(true);
  });
});

describe("S22 · componente WhatsAppTracking y layouts", () => {
  const component = read("src/components/WhatsAppTracking.astro");

  it("escucha clics a nivel de documento en fase de captura", () => {
    expect(component).toMatch(/document\.addEventListener\(\s*"click"/);
    expect(component).toMatch(
      /document\.addEventListener\(\s*"click"[\s\S]*?\}\s*,\s*true\s*,?\s*\)/,
    );
  });

  it("no bloquea la navegación: ni un cancelador del evento", () => {
    // Sin cancelar el evento: el enlace a WhatsApp navega igual que siempre.
    expect(component).not.toContain("preventDefault");
    expect(component).not.toContain("stopPropagation");
  });

  it("usa sendBeacon y cae a fetch keepalive si el navegador no lo tiene", () => {
    expect(component).toContain("navigator.sendBeacon");
    expect(component).toContain("keepalive: true");
    expect(component).toContain(WHATSAPP_CLICK_PATH);
  });

  it("reconoce los dos dominios de WhatsApp y lee clinic/slug del atributo más cercano", () => {
    expect(component).toContain("wa.me");
    expect(component).toContain("api.whatsapp.com");
    expect(component).toContain("data-clinic");
    expect(component).toContain("data-slug");
    // Fallback: la landing del navegador cuando no hay atributos.
    expect(component).toContain("window.location");
  });

  it("toma las UTMs de la URL y no usa cookies ni fingerprinting", () => {
    expect(component).toContain("utm_source");
    expect(component).toContain("utm_medium");
    expect(component).toContain("utm_campaign");
    expect(component).toContain("utm_content");
    expect(component).toContain("utm_term");
    expect(component).not.toContain("document.cookie");
    expect(component).not.toContain("localStorage");
    expect(component).not.toContain("fingerprint");
  });

  it("viaja en el HTML: el layout retira los <script> sin is:inline", () => {
    expect(component).toContain("<script is:inline>");
  });

  for (const layout of ["src/layouts/LandingLayout.astro"]) {
    it(`${layout} monta el componente`, () => {
      const src = read(layout);
      expect(src).toContain('import WhatsAppTracking from "../components/WhatsAppTracking.astro"');
      expect(src).toContain("<WhatsAppTracking />");
    });
  }

  it("toda landing de src/clinics/ con enlace wa.me pasa por uno de los dos layouts", () => {
    // Se comprueba lo que hay en disco, no una lista escrita a mano: si mañana
    // aparece una landing nueva con enlace de WhatsApp, este test la cubre.
    const clinicsDir = join(root, "src/clinics");
    const folders = readdirSync(clinicsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    const checked: string[] = [];
    for (const folder of folders) {
      const files = readdirSync(join(clinicsDir, folder)).filter((f) => f.endsWith(".astro"));
      for (const file of files) {
        const path = `src/clinics/${folder}/${file}`;
        const src = read(path);
        if (!src.includes("wa.me") && !src.includes("api.whatsapp.com")) continue;
        checked.push(path);
        expect(src, path).toMatch(
          /from "\.\.\/\.\.\/layouts\/(LandingLayout|ImplantesSanchezLayout)\.astro"/,
        );
      }
    }
    expect(checked.length).toBeGreaterThan(0);
  });
});

describe("S22 · ruta de Node (VPS) delega en el handler compartido", () => {
  it("src/pages/api/whatsapp-click.ts usa handleWhatsAppClick y no duplica lógica", () => {
    const route = read("src/pages/api/whatsapp-click.ts");
    expect(route).toContain('from "../../../functions/api/whatsapp-click"');
    expect(route).toContain("handleWhatsAppClick");
    expect(route).toContain("export const POST");
    expect(route).toContain("prerender = false");
    // El entorno de servidor sale de la única implementación (`serverEnv`).
    expect(route).toContain("serverEnv");
    // La lógica vive en el handler compartido, no en la ruta.
    expect(route).not.toContain("api.brevo.com");
    expect(route).not.toContain("sendWhatsAppClickNotification");
  });
});
