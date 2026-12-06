import { afterEach, describe, expect, it, vi } from "vitest";
import { buildLeadPayload } from "../src/lib/lead";
import { POST } from "../src/pages/api/lead";
import { handleLeadRequest, clearRateLimit, olvidarReenvios } from "../functions/api/lead";
import {
  GOI_LEADS_HEADER,
  GOI_SHEET_TAB_LEADS,
} from "../functions/api/adapters/goi";
import { resetSheetsFetch, setSheetsFetch } from "../functions/api/adapters/sheets";
import type { Env, LeadAdapter } from "../functions/api/adapters/base";

/*
 * `?test=1&smoke=1`: la corrida del smoke escribe la fila y dispara el píxel,
 * pero NO envía ningún aviso.
 *
 * Motivo real: el plan gratuito de Brevo son 300 correos al día. Los leads
 * reales son ~5 al día (~15 correos), pero una corrida del smoke mandaba ~200 y
 * se comía la cuota, dejando a las clínicas sin aviso de sus pacientes reales.
 *
 * La pareja es obligatoria: `smoke=1` a secas se ignora, porque si no
 * cualquiera podría silenciar el aviso de un lead real añadiendo un parámetro.
 */

const INTERNOS = [
  { email: "gabch15@hotmail.com" },
  { email: "Seguimiento.leads@creativebrainly.com" },
];
const BUZON_CLINICA_GOI = "info@clinicadentalgoi.es";
const EXPO_TOKEN = "ExponentPushToken[smoke-sin-correo]";

interface SeenCall {
  url: string;
  init: RequestInit;
}

/** Ninguna llamada sale a la red: se separan Brevo, Expo y el resto. */
function mockFetchRouter() {
  const brevoCalls: SeenCall[] = [];
  const expoCalls: SeenCall[] = [];
  const otherCalls: SeenCall[] = [];
  const fetchFn = vi.fn(async (url: string, init: RequestInit = {}) => {
    if (url.includes("api.brevo.com")) {
      brevoCalls.push({ url, init });
      return { ok: true, status: 201 } as Response;
    }
    if (url.includes("exp.host")) {
      expoCalls.push({ url, init });
      return { ok: true, status: 200 } as Response;
    }
    otherCalls.push({ url, init });
    return { ok: true, status: 200 } as Response;
  });
  return { fetchFn: fetchFn as unknown as typeof fetch, brevoCalls, expoCalls, otherCalls };
}

const goiLead = {
  clinic: "goi",
  slug: "estetica",
  nombre: "SONDA SIN CORREO",
  telefono: "+34600330333",
  email: "sonda.sin.correo@example.com",
  horario: "manana",
  consent: true,
  hp: "",
  utms: {},
};

function traces(spy: { mock: { calls: unknown[][] } }): string[] {
  return spy.mock.calls.map((args) => String(args[0]));
}

/* -------------------------------------------------------------------------- *
 * Unidad: la pareja. `smoke` sólo calla cuando el alta ya es de prueba.
 * ------------------------------------------------------------------------ */
describe("smoke=1 exige test=1 (decisión de servidor)", () => {
  const okAdapter: LeadAdapter = {
    async persistLead() {
      return { id: "uuid-smoke-1" };
    },
  };
  const env: Env = {
    CLINIC: "goi",
    SHEET_ID_GOI: "sheet-goi",
    BREVO_API_KEY: "brevo_smoke_key",
    EXPO_PUSH_TOKENS: EXPO_TOKEN,
  };

  afterEach(() => {
    clearRateLimit();
    olvidarReenvios();
    vi.unstubAllGlobals();
  });

  it("test=1 + smoke=1: la fila se escribe y no hay Brevo ni push", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { fetchFn, brevoCalls, expoCalls } = mockFetchRouter();
    const persistLead = vi.fn(okAdapter.persistLead);

    const res = await handleLeadRequest(
      { ...goiLead, test: true, smoke: true },
      env,
      { persistLead },
      { ip: "198.51.100.1", fetchFn },
    );

    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, redirect: "/gracias?lead_ok=1", lead_id: "uuid-smoke-1" });
    expect(persistLead).toHaveBeenCalledTimes(1);
    expect(brevoCalls).toHaveLength(0);
    expect(expoCalls).toHaveLength(0);
    // No es un fallo de aviso: sólo una línea informativa con el motivo.
    expect(traces(warn).filter((line) => line.includes("lead_notify_failed"))).toEqual([]);
    expect(traces(warn)).toContain("lead_notify_skipped:smoke:goi");
    warn.mockRestore();
  });

  it("el endpoint de Astro respeta el smoke del CUERPO aunque su URL no traiga la query", async () => {
    // En local el navegador hace POST a `/api/lead` sin query: si el endpoint
    // sólo mira su propia URL, la corrida local manda los avisos. Pasó el
    // 2026-12-06: una ráfaga de correos de prueba al buzón interno.
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { fetchFn, brevoCalls, expoCalls } = mockFetchRouter();
    vi.stubGlobal("fetch", fetchFn);

    const res = await POST({
      request: new Request("https://goi.publiparadentistas.com/api/lead", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...goiLead, test: true, smoke: true }),
      }),
      // `SHEETS_MOCK` para no tocar Google: aquí lo que se prueba es el aviso.
      locals: { runtime: { env: { ...env, SHEETS_MOCK: "1" } } },
      clientAddress: "198.51.100.9",
    } as never);

    expect(res.status).toBe(200);
    expect(brevoCalls).toHaveLength(0);
    expect(expoCalls).toHaveLength(0);
    expect(traces(warn)).toContain("lead_notify_skipped:smoke:goi");
    warn.mockRestore();
  });

  it("smoke=1 a secas se ignora: el alta avisa a la clínica como siempre", async () => {
    const { fetchFn, brevoCalls } = mockFetchRouter();

    const res = await handleLeadRequest(
      { ...goiLead, smoke: true },
      env,
      okAdapter,
      { ip: "198.51.100.2", fetchFn },
    );

    expect(res.status).toBe(200);
    expect(brevoCalls).toHaveLength(1);
    const payload = JSON.parse(String(brevoCalls[0].init.body)) as {
      subject: string;
      to: Array<{ email: string }>;
    };
    expect(payload.subject.startsWith("🧪 TEST · ")).toBe(false);
    expect(payload.to.map((r) => r.email.toLowerCase())).toContain(BUZON_CLINICA_GOI);
  });

  it("smoke=1 no silencia un cuerpo marcado como prueba sin smoke", async () => {
    const { fetchFn, brevoCalls } = mockFetchRouter();

    await handleLeadRequest(
      { ...goiLead, test: true },
      env,
      okAdapter,
      { ip: "198.51.100.3", fetchFn },
    );

    expect(brevoCalls).toHaveLength(1);
  });

  it("un fallo de hoja en smoke tampoco manda el correo de emergencia", async () => {
    const { fetchFn, brevoCalls } = mockFetchRouter();
    const adapter: LeadAdapter = {
      async persistLead() {
        throw new Error("sheets_append_failed:500");
      },
    };

    const res = await handleLeadRequest(
      { ...goiLead, test: true, smoke: true },
      env,
      adapter,
      { ip: "198.51.100.4", fetchFn },
    );

    expect(res.status).toBe(502);
    expect(brevoCalls).toHaveLength(0);
  });
});

/* -------------------------------------------------------------------------- *
 * Cliente: `smoke` viaja en el cuerpo sólo pegado a `test`.
 * ------------------------------------------------------------------------ */
describe("buildLeadPayload: smoke sólo viaja con test", () => {
  const base = {
    clinic: "goi",
    slug: "estetica",
    nombre: "SONDA",
    telefono: "600330333",
    consent: true,
    hp: "",
    cookieHeader: "",
  };

  it("?test=1&smoke=1 marca las dos", () => {
    const payload = buildLeadPayload({ ...base, query: "?test=1&smoke=1" });
    expect(payload.test).toBe(true);
    expect(payload.smoke).toBe(true);
  });

  it("?smoke=1 a secas no se propaga", () => {
    const payload = buildLeadPayload({ ...base, query: "?smoke=1" });
    expect(payload.test).toBeUndefined();
    expect(payload.smoke).toBeUndefined();
  });

  it("?test=1 a secas sigue siendo sólo prueba (PRESERVE)", () => {
    const payload = buildLeadPayload({ ...base, query: "?test=1" });
    expect(payload.test).toBe(true);
    expect(payload.smoke).toBeUndefined();
  });
});

/* -------------------------------------------------------------------------- *
 * Ruta real (la que sirve producción): la query del endpoint se traduce al
 * cuerpo y el alta escribe en la hoja.
 * ------------------------------------------------------------------------ */
describe("POST /api/lead con smoke en la URL del endpoint", () => {
  type RouteContext = Parameters<typeof POST>[0];

  function routeCtx(
    url: string,
    body: unknown,
    ip: string,
    runtimeEnv: Record<string, string>,
  ): RouteContext {
    return {
      request: new Request(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
      locals: { runtime: { env: runtimeEnv } },
      clientAddress: ip,
      url: new URL(url),
    } as unknown as RouteContext;
  }

  function jsonResponse(payload: unknown): Response {
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  /** Escrituras que llegaron a Sheets (para probar que la fila se escribe). */
  let escrituras: string[] = [];

  function stubSheets(): void {
    escrituras = [];
    setSheetsFetch(async (url: string, init: RequestInit = {}) => {
      if (url === "https://oauth2.googleapis.com/token") return jsonResponse({ access_token: "tok" });
      const metodo = (init.method ?? "GET").toUpperCase();
      const decoded = decodeURIComponent(url);
      // Lectura del grid: cabecera + filas en UNA petición (la usa el adaptador
      // para calcular la fila donde ancla la escritura).
      if (metodo === "GET" && decoded.includes("includeGridData")) {
        const rowData = [GOI_LEADS_HEADER].map((cells) => ({
          values: cells.map((cell) => ({ userEnteredValue: { stringValue: cell } })),
        }));
        return jsonResponse({
          sheets: [{ properties: { title: GOI_SHEET_TAB_LEADS }, data: [{ rowData }] }],
        });
      }
      if (metodo !== "GET") {
        escrituras.push(`${metodo} ${decoded}`);
        return jsonResponse({});
      }
      if (decoded.includes(`'${GOI_SHEET_TAB_LEADS}'`)) return jsonResponse({ values: [GOI_LEADS_HEADER] });
      return jsonResponse({ values: [] });
    });
  }

  let cachedSa: string | undefined;
  async function ephemeralSaJson(): Promise<string> {
    if (cachedSa) return cachedSa;
    const pair = await crypto.subtle.generateKey(
      { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true,
      ["sign", "verify"],
    );
    const der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
    let bin = "";
    for (const b of der) bin += String.fromCharCode(b);
    const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(bin)}\n-----END PRIVATE KEY-----\n`;
    cachedSa = JSON.stringify({ client_email: "test@test.iam.gserviceaccount.com", private_key: pem });
    return cachedSa;
  }

  const RUNTIME_ENV = {
    BREVO_API_KEY: "brevo_route_key",
    SHEET_ID_GOI: "sheet-goi",
  };

  async function postRoute(
    url: string,
    body: unknown,
    ip: string,
  ): Promise<{
    status: number;
    json: unknown;
    brevoCalls: SeenCall[];
    expoCalls: SeenCall[];
    escrituras: string[];
  }> {
    clearRateLimit();
    olvidarReenvios();
    const { fetchFn, brevoCalls, expoCalls } = mockFetchRouter();
    vi.stubGlobal("fetch", fetchFn);
    stubSheets();
    try {
      const res = await POST(
        routeCtx(url, body, ip, {
          ...RUNTIME_ENV,
          GOOGLE_SA_JSON: await ephemeralSaJson(),
        }),
      );
      return { status: res.status, json: await res.json(), brevoCalls, expoCalls, escrituras };
    } finally {
      vi.unstubAllGlobals();
      resetSheetsFetch();
    }
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    resetSheetsFetch();
    clearRateLimit();
    olvidarReenvios();
  });

  it("?test=1&smoke=1: cero correos y cero push, y la fila se escribe igual", async () => {
    const { status, json, brevoCalls, expoCalls, escrituras: writes } = await postRoute(
      "https://goi.publiparadentistas.com/api/lead?test=1&smoke=1",
      goiLead,
      "203.0.113.41",
    );

    expect(status).toBe(200);
    expect(json).toEqual({
      ok: true,
      redirect: "/gracias?lead_ok=1",
      lead_id: expect.stringMatching(/^goi-[0-9a-f]{16}$/),
    });
    expect(brevoCalls).toHaveLength(0);
    expect(expoCalls).toHaveLength(0);
    expect(writes.length).toBeGreaterThan(0);
  });

  it("PRESERVE: ?test=1 solo sigue avisando, y sólo a los buzones internos", async () => {
    const { status, brevoCalls } = await postRoute(
      "https://goi.publiparadentistas.com/api/lead?test=1",
      goiLead,
      "203.0.113.42",
    );

    expect(status).toBe(200);
    expect(brevoCalls).toHaveLength(1);
    const payload = JSON.parse(String(brevoCalls[0].init.body)) as {
      subject: string;
      to: Array<{ email: string }>;
    };
    expect(payload.subject).toBe("🧪 TEST · 🟢 GOI · estetica — SONDA SIN CORREO");
    expect(payload.to).toEqual(INTERNOS);
    expect(payload.to.map((r) => r.email.toLowerCase())).not.toContain(BUZON_CLINICA_GOI);
  });

  it("?smoke=1 solo se ignora: alta normal con su aviso a la clínica", async () => {
    const { status, brevoCalls, escrituras: writes } = await postRoute(
      "https://goi.publiparadentistas.com/api/lead?smoke=1",
      goiLead,
      "203.0.113.43",
    );

    expect(status).toBe(200);
    expect(writes.length).toBeGreaterThan(0);
    expect(brevoCalls).toHaveLength(1);
    const payload = JSON.parse(String(brevoCalls[0].init.body)) as {
      subject: string;
      to: Array<{ email: string }>;
    };
    expect(payload.subject.startsWith("🧪 TEST · ")).toBe(false);
    expect(payload.to.map((r) => r.email.toLowerCase())).toContain(BUZON_CLINICA_GOI);
  });

  it("con smoke no queda ningún rastro de lead_notify_failed", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await postRoute(
      "https://goi.publiparadentistas.com/api/lead?test=1&smoke=1",
      goiLead,
      "203.0.113.44",
    );

    expect(traces(warn).filter((line) => line.includes("lead_notify_failed"))).toEqual([]);
    expect(traces(warn).filter((line) => line.includes("lead_notify_skipped:smoke"))).toHaveLength(1);
    warn.mockRestore();
  });
});
