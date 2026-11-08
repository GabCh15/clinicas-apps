import { describe, expect, it } from "vitest";
import { GET, POST } from "../src/pages/api/lead";

/**
 * Sonda de diagnóstico de entorno (`?diag=1`).
 *
 * Motivo: en producción los leads se escriben en la hoja pero Brevo no recibe
 * ni un evento. No hay logs de Pages, así que hace falta evidencia de RUNTIME
 * sobre qué variables ve el handler y de qué capa salen.
 *
 * Reglas fijadas aquí:
 * - `?diag=1` responde SOLO datos no sensibles: nombres de variables y, para
 *   BREVO_API_KEY, presencia + longitud.
 * - Nunca aparece un valor, ni un prefijo suyo (`xkeysib...`).
 * - Sin `?diag=1` el endpoint responde exactamente lo de siempre.
 */

const BREVO_KEY = "xkeysib-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const SHEET_VALUE = "sheet-secreto-kp-dental";
const NOTIFY_VALUE = "info@example-sentinel.com";

type HandlerContext = Parameters<typeof GET>[0];

function ctx(
  url: string,
  init: { method?: string; body?: string; runtimeEnv?: Record<string, string> } = {},
): HandlerContext {
  const request = new Request(url, {
    method: init.method ?? "GET",
    body: init.body,
  });
  return {
    request,
    locals: { runtime: { env: init.runtimeEnv ?? {} } },
    clientAddress: "203.0.113.7",
    url: new URL(url),
  } as unknown as HandlerContext;
}

const RUNTIME_ENV = {
  BREVO_API_KEY: BREVO_KEY,
  SHEET_ID_KP_DENTAL: SHEET_VALUE,
  NOTIFY_TO: NOTIFY_VALUE,
};

/** Todo lo que no puede viajar en la respuesta, ni entero ni troceado. */
function assertNoSecrets(text: string): void {
  expect(text).not.toContain(BREVO_KEY);
  expect(text).not.toContain("xkeysib");
  expect(text).not.toContain(BREVO_KEY.slice(0, 12));
  expect(text).not.toContain(SHEET_VALUE);
  expect(text).not.toContain(NOTIFY_VALUE);
}

describe("GET /api/lead?diag=1 (sonda de entorno)", () => {
  it("devuelve nombres y presencia/longitud de BREVO_API_KEY sin filtrar valores", async () => {
    const res = await GET(
      ctx("https://kp-dental.publiparadentistas.com/api/lead?diag=1", { runtimeEnv: RUNTIME_ENV }),
    );
    const text = await res.text();

    expect(res.status).toBe(200);
    assertNoSecrets(text);

    const body = JSON.parse(text);
    expect(body.ok).toBe(true);
    expect(body.diag).toBe("lead_env");

    // Nombres visibles: lista plana ordenada, sin repetidos.
    expect(Array.isArray(body.env_names)).toBe(true);
    expect(body.env_names).toEqual([...body.env_names].sort());
    expect(new Set(body.env_names).size).toBe(body.env_names.length);

    // BREVO_API_KEY: solo presencia + longitud.
    expect(body.brevo_api_key).toEqual({ present: true, length: BREVO_KEY.length });

    // Capas: solo nombres, nunca valores.
    expect(body.env_sources.runtime.available).toBe(true);
    expect(body.env_sources.runtime.names).toContain("BREVO_API_KEY");
    expect(body.env_sources.runtime.names).toContain("SHEET_ID_KP_DENTAL");
    expect(body.env_sources.runtime.names).toContain("NOTIFY_TO");
    expect(body.env_sources.runtime.names).toEqual([...body.env_sources.runtime.names].sort());
  });

  it("marca BREVO_API_KEY como ausente cuando el runtime no la ve", async () => {
    const res = await GET(ctx("https://kp-dental.publiparadentistas.com/api/lead?diag=1"));
    const text = await res.text();

    expect(res.status).toBe(200);
    const body = JSON.parse(text);
    expect(body.brevo_api_key).toEqual({ present: false, length: 0 });
    expect(body.env_names).not.toContain("BREVO_API_KEY");
    assertNoSecrets(text);
  });

  it("acepta también POST sin cuerpo: la sonda nunca escribe el lead", async () => {
    const res = await POST(ctx("https://kp-dental.publiparadentistas.com/api/lead?diag=1", { method: "POST" }));
    const text = await res.text();

    expect(res.status).toBe(200);
    const body = JSON.parse(text);
    expect(body.diag).toBe("lead_env");
    expect(body.brevo_api_key).toEqual({ present: false, length: 0 });
    assertNoSecrets(text);
  });

  it("con cuerpo de lead válido sigue respondiendo la sonda y no persiste", async () => {
    // Si el camino del lead se ejecutara, el adapter genérico fallaría con
    // "missing SHEET_ID_TEMPLATE" (500) o devolvería {ok:true,redirect}.
    const res = await POST(
      ctx("https://kp-dental.publiparadentistas.com/api/lead?diag=1", {
        method: "POST",
        body: JSON.stringify({
          clinic: "template",
          nombre: "Sonda",
          telefono: "+34600000000",
          email: "sonda@example.com",
          horario: "manana",
          consent: true,
        }),
      }),
    );

    expect(res.status).toBe(200);
    const body = JSON.parse(await res.text());
    expect(body.diag).toBe("lead_env");
    expect(body.redirect).toBeUndefined();
  });
});

describe("POST /api/lead sin ?diag=1 (comportamiento intacto)", () => {
  it("GET sin el parámetro conserva la respuesta anterior: 404 sin cuerpo", async () => {
    const res = await GET(ctx("https://kp-dental.publiparadentistas.com/api/lead"));
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("");
  });

  it("un valor distinto de 1 no activa la sonda", async () => {
    for (const value of ["0", "true", "yes", ""]) {
      const res = await GET(ctx(`https://kp-dental.publiparadentistas.com/api/lead?diag=${value}`));
      expect(res.status).toBe(404);
      expect(await res.text()).toBe("");
    }
  });

  it("POST sin cuerpo sigue devolviendo invalid_json", async () => {
    const res = await POST(ctx("https://kp-dental.publiparadentistas.com/api/lead", { method: "POST" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ ok: false, error: "invalid_json" });
  });

  it("POST con lead válido sigue devolviendo {ok, redirect}", async () => {
    const res = await POST(
      ctx("https://kp-dental.publiparadentistas.com/api/lead", {
        method: "POST",
        body: JSON.stringify({
          clinic: "template",
          nombre: "Sin sonda",
          telefono: "+34611111111",
          email: "sin-sonda@example.com",
          horario: "tarde",
          consent: true,
        }),
        runtimeEnv: { SHEET_ID_TEMPLATE: SHEET_VALUE, SHEETS_MOCK: "1" },
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, redirect: "/gracias?lead_ok=1" });
  });
});
