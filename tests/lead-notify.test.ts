import { describe, expect, it, vi } from "vitest";
import { handleLeadRequest, clearRateLimit } from "../functions/api/lead";
import { sendLeadNotification, DEFAULT_NOTIFY_FROM, DEFAULT_NOTIFY_TO, resolveNotifyTo } from "../functions/api/_lib/notify";
import type { Env, LeadAdapter } from "../functions/api/adapters/base";

const NOTIFY_ENV: Env = {
  CLINIC: "sanchez-arranz",
  SHEET_ID_SANCHEZ_ARRANZ: "sheet-test",
  BREVO_API_KEY: "brevo_test_key",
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

function mockFetchRouter(opts: { brevoOk?: boolean; brevoStatus?: number; failBrevo?: Error } = {}) {
  const brevoCalls: SeenCall[] = [];
  const otherCalls: SeenCall[] = [];
  const fetchFn = vi.fn(async (url: string, init: RequestInit = {}) => {
    if (url.includes("api.brevo.com")) {
      brevoCalls.push({ url, init });
      if (opts.failBrevo) throw opts.failBrevo;
      const ok = opts.brevoOk ?? true;
      const status = opts.brevoStatus ?? (ok ? 201 : 500);
      return { ok: status >= 200 && status < 300, status } as Response;
    }
    // oauth/sheets u otro upstream: no nos metemos
    otherCalls.push({ url, init });
    return { ok: true, status: 200 } as Response;
  });
  return { fetchFn: fetchFn as unknown as typeof fetch, brevoCalls, otherCalls };
}

const okAdapter: LeadAdapter = {
  async persistLead() {
    return { id: "uuid-test-1" };
  },
};

describe("lead notify (Brevo)", () => {
  it("llama a Brevo en lead ok con redirect (sanchez 7+), con nombre/telefono/slug", async () => {
    clearRateLimit();
    const { fetchFn, brevoCalls } = mockFetchRouter();
    const res = await handleLeadRequest(sanchez7, NOTIFY_ENV, okAdapter, {
      ip: "10.9.0.1",
      fetchFn,
    });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, redirect: "/gracias?lead_ok=1" });
    expect(brevoCalls).toHaveLength(1);
    const [{ url, init }] = brevoCalls;
    expect(url).toBe("https://api.brevo.com/v3/smtp/email");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["api-key"]).toBe("brevo_test_key");
    const payload = JSON.parse(init.body as string);
    expect(payload.sender).toEqual({ email: "Clinica <leads@tudominio.com>" });
    // Regla del 2026-10-19: Sánchez Arranz SUMA el buzón de la clínica a los
    // destinatarios actuales (nadie pierde la copia del lead).
    expect(payload.to).toEqual([
      { email: "info@clinicasanchezarranz.com" },
      { email: "gabch15@hotmail.com" },
      { email: "Seguimiento.leads@creativebrainly.com" },
    ]);
    expect(payload.subject).toBe("🔵 SA · IMP — Lucía Gil");
    expect(payload.textContent).toContain("Nombre: Lucía Gil");
    expect(payload.textContent).toContain("Teléfono: 612345678");
    expect(payload.textContent).toContain("Slug: implantes");
    expect(payload.textContent).toContain("utm_source=meta");
    expect(payload.textContent).not.toContain("consent");
  });

  it("llama a Brevo en peques ≤6 (redirect con ?id=)", async () => {
    clearRateLimit();
    const { fetchFn, brevoCalls } = mockFetchRouter();
    const res = await handleLeadRequest(peque6, NOTIFY_ENV, okAdapter, {
      ip: "10.9.0.2",
      fetchFn,
    });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, redirect: "/gracias-vuelta-peques?id=uuid-test-1" });
    expect(brevoCalls).toHaveLength(1);
    const payload = JSON.parse(brevoCalls[0].init.body as string);
    expect(payload.subject).toBe("🔵 SA · VC — Lucía Gil");
    expect(payload.textContent).toContain("Slug: vuelta-cole");
  });

  it("sanchez-arranz con NOTIFY_TO propio: se suma al env y no duplica (ni con mayúsculas distintas)", async () => {
    clearRateLimit();
    const { fetchFn, brevoCalls } = mockFetchRouter();
    const env: Env = {
      ...NOTIFY_ENV,
      NOTIFY_TO: "Seguimiento.leads@creativebrainly.com, Info@ClinicaSanchezArranz.com",
    };
    const res = await handleLeadRequest(sanchez7, env, okAdapter, { ip: "10.9.1.1", fetchFn });
    expect(res.status).toBe(200);
    expect(brevoCalls).toHaveLength(1);
    const payload = JSON.parse(brevoCalls[0].init.body as string);
    expect(payload.to).toEqual([
      { email: "info@clinicasanchezarranz.com" },
      { email: "Seguimiento.leads@creativebrainly.com" },
    ]);
  });

  it("otra clínica: los destinatarios quedan intactos (el buzón de sánchez no se filtra)", async () => {
    clearRateLimit();
    const { fetchFn, brevoCalls } = mockFetchRouter();
    const goi = { ...sanchez7, clinic: "goi", nombre: "Ana Ruiz", email: "ana@example.com", horario: "manana" };
    const res = await handleLeadRequest(
      goi,
      { ...NOTIFY_ENV, NOTIFY_TO: "seguimiento@otra-clinica.com" },
      okAdapter,
      { ip: "10.9.1.2", fetchFn },
    );
    expect(res.status).toBe(200);
    expect(brevoCalls).toHaveLength(1);
    const payload = JSON.parse(brevoCalls[0].init.body as string);
    expect(payload.to).toEqual([{ email: "seguimiento@otra-clinica.com" }]);
    expect(payload.textContent).not.toContain("clinicasanchezarranz.com");
  });

  it("NO llama en spam (honeypot) ni en 400", async () => {
    clearRateLimit();
    const { fetchFn, brevoCalls } = mockFetchRouter();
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
    expect(brevoCalls).toHaveLength(0);
  });

  it("NO llama en paso 1 dentalara (sin redirect)", async () => {
    clearRateLimit();
    const { fetchFn, brevoCalls } = mockFetchRouter();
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
    expect(brevoCalls).toHaveLength(0);
  });

  it("Brevo caído (500) o timeout → lead sigue 200 ok", async () => {
    clearRateLimit();
    const down = mockFetchRouter({ brevoOk: false, brevoStatus: 500 });
    const r1 = await handleLeadRequest(sanchez7, NOTIFY_ENV, okAdapter, {
      ip: "10.9.0.6",
      fetchFn: down.fetchFn,
    });
    expect(r1.status).toBe(200);
    expect(r1.json).toEqual({ ok: true, redirect: "/gracias?lead_ok=1" });
    expect(down.brevoCalls).toHaveLength(1);

    const abortErr = new Error("aborted");
    abortErr.name = "AbortError";
    const hanging = mockFetchRouter({ failBrevo: abortErr });
    const r2 = await handleLeadRequest(sanchez7, NOTIFY_ENV, okAdapter, {
      ip: "10.9.0.7",
      fetchFn: hanging.fetchFn,
    });
    expect(r2.status).toBe(200);
    expect(r2.json).toEqual({ ok: true, redirect: "/gracias?lead_ok=1" });
  });

  it("sin BREVO_API_KEY ni NOTIFY_FROM → skip silencioso (sin fetch), lead 200", async () => {
    clearRateLimit();
    const { fetchFn, brevoCalls } = mockFetchRouter();
    const bare: Env = { CLINIC: "sanchez-arranz", SHEET_ID_SANCHEZ_ARRANZ: "sheet-test" };
    const res = await handleLeadRequest(sanchez7, bare, okAdapter, {
      ip: "10.9.0.8",
      fetchFn,
    });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, redirect: "/gracias?lead_ok=1" });
    expect(brevoCalls).toHaveLength(0);
  });

  it("con key pero sin NOTIFY_FROM → remitente default en código", async () => {
    clearRateLimit();
    const { fetchFn, brevoCalls } = mockFetchRouter();
    const env: Env = { CLINIC: "sanchez-arranz", BREVO_API_KEY: "brevo_test_key" };
    const res = await handleLeadRequest(sanchez7, env, okAdapter, {
      ip: "10.9.0.9",
      fetchFn,
    });
    expect(res.status).toBe(200);
    expect(brevoCalls).toHaveLength(1);
    const payload = JSON.parse(brevoCalls[0].init.body as string);
    expect(payload.sender).toEqual({ email: DEFAULT_NOTIFY_FROM });
  });

  it("sendLeadNotification: slug ausente → 'general'; error de red → {sent:false} sin lanzar", async () => {
    const { fetchFn, brevoCalls } = mockFetchRouter();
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
    const okPayload = JSON.parse(brevoCalls[0].init.body as string);
    expect(okPayload.subject).toBe("🟢 GOI · general — A");
    expect(okPayload.textContent).toContain("Nombre: A");
    expect(okPayload.textContent).not.toContain("Slug:");

    const netErr = new Error("boom");
    const failing = mockFetchRouter({ failBrevo: netErr });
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

  it("dentalara TCAE: subject 🔴 DE · TCAE y cuerpo con campos de reclutamiento", async () => {
    const { fetchFn, brevoCalls } = mockFetchRouter();
    const ok = await sendLeadNotification({
      fetchFn,
      apiKey: "k",
      from: "f@dominio.com",
      to: "t@example.com",
      row: {
        nombre: "Nerea Varela",
        telefono: "600111222",
        email: "nerea@example.com",
        slug: "reclutamiento-tcae",
        consent: true,
        clinic: "dentalara",
        utms: { utm_source: "meta" },
        titulacion: "TCAE",
        experiencia: "2 años",
        manejo_radio: "Sí",
        manejo_gesden: "No",
        apoyo_recepcion: "Sí",
        motivacion: "Quiero crecer",
      },
      clinic: "dentalara",
      redirect: "/gracias?lead_ok=1",
    });
    expect(ok).toEqual({ sent: true });
    const payload = JSON.parse(brevoCalls[0].init.body as string);
    expect(payload.subject).toBe("🔴 DE · TCAE — Nerea Varela");
    expect(payload.textContent).toContain("Slug: reclutamiento-tcae");
    expect(payload.textContent).toContain("Titulación: TCAE");
    expect(payload.textContent).toContain("Experiencia: 2 años");
    expect(payload.textContent).toContain("Manejo radio: Sí");
    expect(payload.textContent).toContain("Manejo Gesden: No");
    expect(payload.textContent).toContain("Apoyo recepción: Sí");
    expect(payload.textContent).toContain("Motivación: Quiero crecer");
    expect(payload.textContent).toContain("utm_source=meta");
  });

  it("clínica desconocida → ⚪ + clínica en crudo", async () => {
    const { fetchFn, brevoCalls } = mockFetchRouter();
    const ok = await sendLeadNotification({
      fetchFn,
      apiKey: "k",
      from: "f@dominio.com",
      to: "t@example.com",
      row: {
        nombre: "Ana Ruiz",
        telefono: "600333444",
        slug: "implantes",
        consent: true,
        clinic: "acme-dental",
        utms: {},
      },
      clinic: "acme-dental",
      redirect: "/gracias?lead_ok=1",
    });
    expect(ok).toEqual({ sent: true });
    const payload = JSON.parse(brevoCalls[0].init.body as string);
    expect(payload.subject).toBe("⚪ acme-dental · IMP — Ana Ruiz");
    expect(payload.textContent).toContain("Clínica: acme-dental");
  });
});

describe("resolveNotifyTo (destinatarios por clínica)", () => {
  it("clínica declarada: suma su buzón al env, o al default si no hay env", () => {
    expect(resolveNotifyTo("sanchez-arranz", undefined)).toBe(
      `info@clinicasanchezarranz.com,${DEFAULT_NOTIFY_TO}`,
    );
    expect(resolveNotifyTo("sanchez-arranz", "a@b.com")).toBe("info@clinicasanchezarranz.com,a@b.com");
  });

  it("clínica sin declarar: devuelve el env tal cual, o el default", () => {
    expect(resolveNotifyTo("goi", "a@b.com, c@d.com")).toBe("a@b.com,c@d.com");
    expect(resolveNotifyTo("goi", undefined)).toBe(DEFAULT_NOTIFY_TO);
    expect(resolveNotifyTo("acme-dental", "")).toBe(DEFAULT_NOTIFY_TO);
  });

  it("no duplica y normaliza mayúsculas y espacios", () => {
    expect(resolveNotifyTo("sanchez-arranz", " Info@ClinicaSanchezArranz.com , b@c.com ")).toBe(
      "info@clinicasanchezarranz.com,b@c.com",
    );
  });
});
