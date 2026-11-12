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

const sanchezClick = {
  clinic: "sanchez-arranz",
  slug: "implantes",
  landing: "/implantes?utm_source=meta",
  utms: {
    utm_source: "meta",
    utm_medium: "paid_social",
    utm_campaign: "noviembre",
    utm_content: "video-a",
    utm_term: "implantes-coruna",
  },
};

const SANCHEZ_ROW = [
  CLICK_DATE,
  "/implantes?utm_source=meta",
  "implantes",
  "meta",
  "paid_social",
  "noviembre",
  "video-a",
  "implantes-coruna",
];

let warn: ReturnType<typeof vi.spyOn>;

beforeAll(async () => {
  ENV = {
    SHEET_ID_SANCHEZ_ARRANZ: SHEET_ID,
    SHEET_ID_GOI: "sheet-goi",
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
    const res = await handleWhatsAppClick(clickRequest(sanchezClick), ENV, {
      fetchFn: sheet.fetchFn,
      now: CLICK_AT,
    });

    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, recorded: true });

    const tab = sheet.tabs.get(WHATSAPP_SHEET_TAB);
    expect(tab).toBeDefined();
    expect(tab!.header).toEqual([...WHATSAPP_SHEET_HEADER]);
    expect(tab!.rows).toEqual([SANCHEZ_ROW]);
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
    const first = await handleWhatsAppClick(clickRequest(sanchezClick), ENV, {
      fetchFn: sheet.fetchFn,
      now: CLICK_AT,
    });
    const second = await handleWhatsAppClick(clickRequest(sanchezClick), ENV, {
      fetchFn: sheet.fetchFn,
      now: new Date(CLICK_AT.getTime() + 5_000),
    });

    expect(first.json).toEqual({ ok: true, recorded: true });
    expect(second.json).toEqual({ ok: true, recorded: true });
    const tab = sheet.tabs.get(WHATSAPP_SHEET_TAB)!;
    expect(tab.rows).toHaveLength(2);
    expect(tab.rows[0]).toEqual(SANCHEZ_ROW);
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

    const res = await handleWhatsAppClick(clickRequest(sanchezClick), ENV, {
      fetchFn: sheet.fetchFn,
      now: CLICK_AT,
    });

    expect(res.json).toEqual({ ok: true, recorded: true });
    const tab = sheet.tabs.get(WHATSAPP_SHEET_TAB)!;
    // La fila 1 del dueño no se reescribe ni se reordena.
    expect(sheet.calls.filter((call) => call.kind === "header-write")).toEqual([]);
    expect(tab.header).toEqual(ownerHeader);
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
    ]);
    // Una sola escritura de datos, y nada de reescribir la fila 1.
    expect(sheet.calls.filter((call) => call.kind === "append")).toHaveLength(1);
    expect(sheet.calls.filter((call) => call.kind === "header-write")).toHaveLength(0);
  });

  it("si la pestaña existe con una cabecera parcial, agrega las columnas que faltan al final", async () => {
    // Pestaña creada a mano por el dueño con sólo dos columnas: la app no
    // reordena lo que ya hay, suma sus columnas al final y escribe la fila.
    const sheet = fakeSheets({
      [WHATSAPP_SHEET_TAB]: { header: ["FECHA", "LANDING"], rows: [["01/01/2026 09:00", "/vieja"]] },
    });

    const res = await handleWhatsAppClick(clickRequest(sanchezClick), ENV, {
      fetchFn: sheet.fetchFn,
      now: CLICK_AT,
    });

    expect(res.json).toEqual({ ok: true, recorded: true });
    const tab = sheet.tabs.get(WHATSAPP_SHEET_TAB)!;
    // Lo del dueño conserva su orden; lo que faltaba se agrega al final.
    expect(tab.header).toEqual(["FECHA", "LANDING", "SLUG", "UTM_SOURCE", "UTM_MEDIUM", "UTM_CAMPAIGN", "UTM_CONTENT", "UTM_TERM"]);
    expect(tab.rows[0]).toEqual(["01/01/2026 09:00", "/vieja"]);
    expect(tab.rows[1]).toEqual(SANCHEZ_ROW);
  });

  it("no guarda datos personales: no hay formulario y nada se inventa", async () => {
    // Un payload con datos personales (que el componente nunca manda) no debe
    // filtrarlos a la hoja: el contrato son las 8 columnas del clic.
    const sheet = fakeSheets();
    await handleWhatsAppClick(
      clickRequest({
        ...sanchezClick,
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
    expect(row).toEqual(SANCHEZ_ROW);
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
    const res = await handleWhatsAppClick(clickRequest(sanchezClick), ENV, {
      fetchFn: failing.fetchFn,
      now: CLICK_AT,
    });

    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, recorded: false });
    expect(warnedWith("whatsapp_click_sheet_error:sanchez-arranz:implantes")).toBe(true);
    // Un fallo de red no entra en bucle: token + UNA llamada a Sheets.
    expect(failing.calls.filter((url) => !url.includes("oauth2.googleapis.com"))).toHaveLength(1);
  });

  it("sin SHEET_ID_<CLINICA> no rompe: 200, sin escritura y con rastro", async () => {
    const sheet = fakeSheets();
    const res = await handleWhatsAppClick(clickRequest(sanchezClick), {}, {
      fetchFn: sheet.fetchFn,
    });

    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, recorded: false });
    expect(sheet.calls).toEqual([]);
    expect(warnedWith("whatsapp_click_sheet_skipped_missing_sheet_id:sanchez-arranz")).toBe(true);
  });

  it("SHEETS_MOCK=1 (dev/e2e): no toca Google y lo registra", async () => {
    const sheet = fakeSheets();
    const res = await handleWhatsAppClick(clickRequest(sanchezClick), { ...ENV, SHEETS_MOCK: "1" }, {
      fetchFn: sheet.fetchFn,
    });

    expect(res.json).toEqual({ ok: true, recorded: false });
    expect(sheet.calls).toEqual([]);
    expect(warnedWith("whatsapp_click_sheet_skipped_mock:sanchez-arranz:implantes")).toBe(true);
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
      [CLICK_DATE, "/estetica", "estetica", "", "", "", "", ""],
    ]);
    // Sólo se consulta la hoja de la clínica del clic.
    expect(sheet.calls.filter((call) => call.kind === "metadata")).toHaveLength(1);
  });

  it("FECHA va en hora de Madrid, mismo formato humano que las pestañas de campaña", async () => {
    const sheet = fakeSheets();
    await handleWhatsAppClick(clickRequest(sanchezClick), ENV, {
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

  for (const layout of [
    "src/layouts/LandingLayout.astro",
    "src/layouts/ImplantesSanchezLayout.astro",
  ]) {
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
    // La landing de implantes de sanchez-arranz va por su layout propio.
    expect(read("src/clinics/sanchez-arranz/implantes.astro")).toContain(
      'from "../../layouts/ImplantesSanchezLayout.astro"',
    );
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
