import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST, SERVER_ENV_PRECEDENCE, serverEnv } from "../src/pages/api/lead";
import { clearRateLimit } from "../functions/api/lead";

/**
 * De dónde salen las variables del servidor para /api/lead.
 *
 * Cloudflare Pages las inyecta en `locals.runtime.env` (`workerd` no tiene
 * `process.env`). Un despliegue en un VPS con `@astrojs/node` no tiene
 * `locals.runtime`: las variables llegan por `process.env` (el
 * `EnvironmentFile` de systemd). Si esa capa se pierde, `GOOGLE_SA_JSON` y
 * `SHEET_ID_*` no llegan y el formulario responde 500.
 *
 * Precedencia, de menor a mayor: import.meta.env < process.env <
 * locals.runtime.env.
 */

const PROCESS_KEYS = ["SHEET_ID_TEMPLATE", "GOOGLE_SA_JSON", "BREVO_API_KEY", "CLINIC"];
let savedProcessEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  savedProcessEnv = {};
  for (const key of PROCESS_KEYS) {
    savedProcessEnv[key] = process.env[key];
    delete process.env[key];
  }
  clearRateLimit();
});

afterEach(() => {
  for (const key of PROCESS_KEYS) {
    const value = savedProcessEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  clearRateLimit();
});

describe("serverEnv: precedencia explícita de las capas", () => {
  it("declara el orden de menor a mayor (el último gana)", () => {
    expect(SERVER_ENV_PRECEDENCE).toEqual(["import.meta.env", "process.env", "locals.runtime.env"]);
  });

  it("sin locals.runtime toma process.env", () => {
    process.env.SHEET_ID_TEMPLATE = "sheet-proceso";
    expect(serverEnv({}, {}).SHEET_ID_TEMPLATE).toBe("sheet-proceso");
  });

  it("process.env pisa a import.meta.env: el build no secuestra el runtime", () => {
    process.env.SHEET_ID_TEMPLATE = "sheet-proceso";
    expect(serverEnv({}, { SHEET_ID_TEMPLATE: "sheet-build" }).SHEET_ID_TEMPLATE).toBe("sheet-proceso");
  });

  it("locals.runtime.env pisa a process.env: en Cloudflare manda el borde", () => {
    process.env.SHEET_ID_TEMPLATE = "sheet-proceso";
    const env = serverEnv(
      { runtime: { env: { SHEET_ID_TEMPLATE: "sheet-borde" } } },
      { SHEET_ID_TEMPLATE: "sheet-build" },
    );
    expect(env.SHEET_ID_TEMPLATE).toBe("sheet-borde");
  });

  it("import.meta.env sigue siendo la capa de abajo (dev / .env)", () => {
    const env = serverEnv(undefined, { CLINIC: "template", SHEET_ID_TEMPLATE: "sheet-dev" });
    expect(env.CLINIC).toBe("template");
    expect(env.SHEET_ID_TEMPLATE).toBe("sheet-dev");
  });

  it("sin objetos de entorno no revienta (Node no define import.meta.env)", () => {
    process.env.SHEET_ID_TEMPLATE = "sheet-proceso";
    const env = serverEnv(undefined, undefined as unknown as Record<string, unknown>);
    expect(env.SHEET_ID_TEMPLATE).toBe("sheet-proceso");
    // Lo que no esté ni en el build ni en process.env simplemente no aparece.
    expect(serverEnv(undefined, {})).not.toHaveProperty("GOOGLE_SA_JSON");
  });

  it("locals sin runtime y sin process.env cae a las variables del build", () => {
    expect(serverEnv({}, { SHEET_ID_TEMPLATE: "sheet-build" }).SHEET_ID_TEMPLATE).toBe("sheet-build");
  });

  it("sólo copia strings: los no-string del runtime no envenenan el env", () => {
    const env = serverEnv(
      { runtime: { env: { SHEET_ID_TEMPLATE: 42, SHEETS_MOCK: true, CLINIC: "template" } } },
      { SHEET_ID_TEMPLATE: "sheet-build" },
    );
    expect(env.SHEET_ID_TEMPLATE).toBe("sheet-build");
    expect(env).not.toHaveProperty("SHEETS_MOCK");
    expect(env.CLINIC).toBe("template");
  });
});

describe("POST /api/lead en un servidor Node (sin locals.runtime)", () => {
  const body = {
    clinic: "template",
    nombre: "Ana Ruiz",
    telefono: "+34612345678",
    email: "ana@example.com",
    horario: "tarde",
    consent: true,
    utms: {},
  };

  function postCommand(locals: unknown) {
    return POST({
      request: new Request("https://template.example/api/lead", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
      locals,
      url: new URL("https://template.example/api/lead"),
    } as unknown as Parameters<typeof POST>[0]);
  }

  it("el lead lee SHEET_ID_* de process.env cuando no existe locals.runtime", async () => {
    process.env.SHEET_ID_TEMPLATE = "sheet-proceso";
    const res = await postCommand({});
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, redirect: "/gracias?lead_ok=1" });
  });

  it("control: sin process.env ni runtime el mismo POST falla por falta de credenciales", async () => {
    const res = await postCommand({});
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ ok: false, error: "missing SHEET_ID_TEMPLATE" });
  });

  it("control: con locals.runtime.env el lead sigue funcionando igual que en Cloudflare", async () => {
    const res = await postCommand({ runtime: { env: { SHEET_ID_TEMPLATE: "sheet-borde" } } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, redirect: "/gracias?lead_ok=1" });
  });
});
