import { describe, expect, it, vi } from "vitest";
import { handleLeadRequest, clearRateLimit } from "../functions/api/lead";
import { sendLeadNotification, DEFAULT_NOTIFY_TO } from "../functions/api/_lib/notify";
import type { Env, LeadAdapter } from "../functions/api/adapters/base";

const NOTIFY_ENV: Env = {
  CLINIC: "sanchez-arranz",
  SHEET_ID_SANCHEZ_ARRANZ: "sheet-test",
  RESEND_API_KEY: "re_test_key",
  NOTIFY_FROM: "Clinica <leads@tudominio.com>",
};

const sanchez7 = {
  clinic: "sanchez-arranz",
  nombre: "Lucía Gil",
  telefono: "612345678",
  email: "lucia@example.com",
  slug: "implantes",
  edad: "7-o-mas",
  consent: true,
  hp: "",
  utms: { utm_source: "meta" },
};

const peque6 = {
  ...sanchez7,
  edad: "6-o-menos",
  slug: "vuelta-cole",
};

interface SeenCall {
  url: string;
  init: RequestInit;
}

function mockFetchRouter(opts: { resendOk?: boolean; resendStatus?: number; failResend?: Error } = {}) {
  const resendCalls: SeenCall[] = [];
  const otherCalls: SeenCall[] = [];
  const fetchFn = vi.fn(async (url: string, init: RequestInit = {}) => {
    if (url.includes("api.resend.com")) {
      resendCalls.push({ url, init });
      if (opts.failResend) throw opts.failResend;
      return { ok: opts.resendOk ?? true, status: opts.resendStatus ?? 200 } as Response;
    }
    // oauth/sheets u otro upstream: no nos metemos
    otherCalls.push({ url, init });
    return { ok: true, status: 200 } as Response;
  });
  return { fetchFn: fetchFn as unknown as typeof fetch, resendCalls, otherCalls };
}

const okAdapter: LeadAdapter = {
  async persistLead() {
    return { id: "uuid-test-1" };
  },
};

describe("lead notify (Resend)", () => {
  it("llama a Resend en lead ok con redirect (sanchez 7+), con nombre/telefono/slug", async () => {
    clearRateLimit();
    const { fetchFn, resendCalls } = mockFetchRouter();
    const res = await handleLeadRequest(sanchez7, NOTIFY_ENV, okAdapter, {
      ip: "10.9.0.1",
      fetchFn,
    });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, redirect: "/gracias?lead_ok=1" });
    expect(resendCalls).toHaveLength(1);
    const [{ url, init }] = resendCalls;
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer re_test_key");
    const payload = JSON.parse(init.body as string);
    expect(payload.from).toBe("Clinica <leads@tudominio.com>");
    expect(payload.to).toEqual([DEFAULT_NOTIFY_TO]);
    expect(payload.subject).toContain("sanchez-arranz");
    expect(payload.subject).toContain("implantes");
    expect(payload.text).toContain("Lucía Gil");
    expect(payload.text).toContain("612345678");
    expect(payload.text).toContain("implantes");
  });

  it("llama a Resend en peques ≤6 (redirect con ?id=)", async () => {
    clearRateLimit();
    const { fetchFn, resendCalls } = mockFetchRouter();
    const res = await handleLeadRequest(peque6, NOTIFY_ENV, okAdapter, {
      ip: "10.9.0.2",
      fetchFn,
    });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, redirect: "/gracias-vuelta-peques?id=uuid-test-1" });
    expect(resendCalls).toHaveLength(1);
    const payload = JSON.parse(resendCalls[0].init.body as string);
    expect(payload.text).toContain("vuelta-cole");
  });

  it("NO llama en spam (honeypot) ni en 400", async () => {
    clearRateLimit();
    const { fetchFn, resendCalls } = mockFetchRouter();
    const spam = await handleLeadRequest({ ...sanchez7, hp: "bot" }, NOTIFY_ENV, okAdapter, {
      ip: "10.9.0.3",
      fetchFn,
    });
    expect(spam.status).toBe(200);
    const bad = await handleLeadRequest({ ...sanchez7, clinic: "evil" }, NOTIFY_ENV, okAdapter, {
      ip: "10.9.0.4",
      fetchFn,
    });
    expect(bad.status).toBe(400);
    expect(resendCalls).toHaveLength(0);
  });

  it("NO llama en paso 1 dentalara (sin redirect)", async () => {
    clearRateLimit();
    const { fetchFn, resendCalls } = mockFetchRouter();
    const res = await handleLeadRequest(
      {
        clinic: "dentalara",
        nombre: "Juan Pérez",
        telefono: "612345678",
        email: "juan@example.com",
        consent: true,
        step: 1,
      },
      { ...NOTIFY_ENV, SHEET_ID_DENTALARA: "sheet-dent" },
      okAdapter,
      { ip: "10.9.0.5", fetchFn },
    );
    expect(res.status).toBe(200);
    expect(res.json).toHaveProperty("lead_id");
    expect(res.json).not.toHaveProperty("redirect");
    expect(resendCalls).toHaveLength(0);
  });

  it("Resend caído (500) o timeout → lead sigue 200 ok", async () => {
    clearRateLimit();
    const down = mockFetchRouter({ resendOk: false, resendStatus: 500 });
    const r1 = await handleLeadRequest(sanchez7, NOTIFY_ENV, okAdapter, {
      ip: "10.9.0.6",
      fetchFn: down.fetchFn,
    });
    expect(r1.status).toBe(200);
    expect(r1.json).toEqual({ ok: true, redirect: "/gracias?lead_ok=1" });
    expect(down.resendCalls).toHaveLength(1);

    const abortErr = new Error("aborted");
    abortErr.name = "AbortError";
    const hanging = mockFetchRouter({ failResend: abortErr });
    const r2 = await handleLeadRequest(sanchez7, NOTIFY_ENV, okAdapter, {
      ip: "10.9.0.7",
      fetchFn: hanging.fetchFn,
    });
    expect(r2.status).toBe(200);
    expect(r2.json).toEqual({ ok: true, redirect: "/gracias?lead_ok=1" });
  });

  it("sin RESEND_API_KEY ni NOTIFY_FROM → skip silencioso (sin fetch), lead 200", async () => {
    clearRateLimit();
    const { fetchFn, resendCalls } = mockFetchRouter();
    const bare: Env = { CLINIC: "sanchez-arranz", SHEET_ID_SANCHEZ_ARRANZ: "sheet-test" };
    const res = await handleLeadRequest(sanchez7, bare, okAdapter, {
      ip: "10.9.0.8",
      fetchFn,
    });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, redirect: "/gracias?lead_ok=1" });
    expect(resendCalls).toHaveLength(0);
  });

  it("sendLeadNotification: slug ausente → 'general'; error de red → {sent:false} sin lanzar", async () => {
    const { fetchFn, resendCalls } = mockFetchRouter();
    const ok = await sendLeadNotification({
      fetchFn,
      apiKey: "k",
      from: "f@dominio.com",
      to: "t@example.com",
      row: { nombre: "A", telefono: "123456", consent: true, clinic: "goi", utms: {} },
      clinic: "goi",
      redirect: "/gracias?lead_ok=1",
    });
    expect(ok).toEqual({ sent: true });
    expect(JSON.parse(resendCalls[0].init.body as string).subject).toBe("[goi] Nuevo lead — general");

    const netErr = new Error("boom");
    const failing = mockFetchRouter({ failResend: netErr });
    const bad = await sendLeadNotification({
      fetchFn: failing.fetchFn,
      apiKey: "k",
      from: "f@dominio.com",
      to: "t@example.com",
      row: { nombre: "A", telefono: "123456", consent: true, clinic: "goi", utms: {} },
      clinic: "goi",
      redirect: "/gracias?lead_ok=1",
    });
    expect(bad).toEqual({ sent: false, reason: "boom" });
  });
});
