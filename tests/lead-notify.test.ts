import { afterEach, describe, expect, it, vi } from "vitest";
import { handleLeadRequest, clearRateLimit, olvidarReenvios } from "../functions/api/lead";
import { POST } from "../src/pages/api/lead";
import {
  GOI_SHEET_HEADER,
  GOI_SHEET_TAB_ESTETICA,
  goiIngestaHeader,
  goiIngestaTab,
} from "../functions/api/adapters/goi";
import { resetSheetsFetch, setSheetsFetch } from "../functions/api/adapters/sheets";
import {
  sendLeadNotification,
  DEFAULT_NOTIFY_FROM,
  DEFAULT_NOTIFY_FROM,
  DEFAULT_NOTIFY_TO,
  isRecruitmentSlug,
  resolveNotifyTo,
} from "../functions/api/_lib/notify";
import type { Env, LeadAdapter } from "../functions/api/adapters/base";

const NOTIFY_ENV: Env = {
  CLINIC: "sanchez-arranz",
  SHEET_ID_SANCHEZ_ARRANZ: "sheet-test",
  BREVO_API_KEY: "brevo_test_key",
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
    olvidarReenvios();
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
    expect(payload.sender).toEqual({ email: DEFAULT_NOTIFY_FROM });
    // Regla del 2026-10-19: Sánchez Arranz SUMA el buzón de la clínica a los
    // destinatarios actuales (nadie pierde la copia del lead).
    expect(payload.to).toEqual([
      { email: "info@clinicasanchezarranz.com" },
      { email: "alvaro@clinicasanchezarranz.com" },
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
    olvidarReenvios();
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

  it("sanchez-arranz con env incompleto: el env SOLO agrega (clínica + base) y no duplica gabch15 ni con mayúsculas distintas", async () => {
    clearRateLimit();
    olvidarReenvios();
    const { fetchFn, brevoCalls } = mockFetchRouter();
    const env: Env = { ...NOTIFY_ENV, NOTIFY_TO: "GABCH15@Hotmail.com" };
    const res = await handleLeadRequest(sanchez7, env, okAdapter, { ip: "10.9.1.1", fetchFn });
    expect(res.status).toBe(200);
    expect(brevoCalls).toHaveLength(1);
    const payload = JSON.parse(brevoCalls[0].init.body as string);
    // Regla: lo declarado en el código (clínica + base) siempre recibe; el env
    // no puede quitar a nadie, solo agregar.
    expect(payload.to).toEqual([
      { email: "info@clinicasanchezarranz.com" },
      { email: "alvaro@clinicasanchezarranz.com" },
      { email: "gabch15@hotmail.com" },
      { email: "Seguimiento.leads@creativebrainly.com" },
    ]);
  });

  it("otra clínica con env incompleto: recibe la base completa y el buzón de sánchez no se filtra", async () => {
    clearRateLimit();
    olvidarReenvios();
    const { fetchFn, brevoCalls } = mockFetchRouter();
    const goi = { ...sanchez7, clinic: "goi", nombre: "Ana Ruiz", email: "ana@example.com", horario: "manana" };
    const res = await handleLeadRequest(
      goi,
      { ...NOTIFY_ENV, NOTIFY_TO: "gabch15@hotmail.com" },
      okAdapter,
      { ip: "10.9.1.2", fetchFn },
    );
    expect(res.status).toBe(200);
    expect(brevoCalls).toHaveLength(1);
    const payload = JSON.parse(brevoCalls[0].init.body as string);
    expect(payload.to).toEqual([
      { email: "info@clinicadentalgoi.es" },
      { email: "gabch15@hotmail.com" },
      { email: "Seguimiento.leads@creativebrainly.com" },
    ]);
    expect(payload.textContent).not.toContain("clinicasanchezarranz.com");
  });

  it("NO llama en spam (honeypot) ni en 400", async () => {
    clearRateLimit();
    olvidarReenvios();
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
    olvidarReenvios();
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
    olvidarReenvios();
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
    olvidarReenvios();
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

  it("SHEETS_MOCK=1 (corrida local o e2e) → ningún aviso: ni Brevo ni push", async () => {
    // El flag ya significa "stub local/de desarrollo, no toca el mundo
    // exterior" en los adapters. Acá cierra el otro borde: una corrida local
    // con la BREVO_API_KEY real le mandaba correos de prueba a la clínica.
    clearRateLimit();
    olvidarReenvios();
    const { fetchFn, brevoCalls, otherCalls } = mockFetchRouter();
    const env: Env = { ...NOTIFY_ENV, SHEETS_MOCK: "1", EXPO_PUSH_TOKENS: "ExponentPushToken[abc]" };
    const res = await handleLeadRequest(sanchez7, env, okAdapter, { ip: "10.9.2.1", fetchFn });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, redirect: "/gracias?lead_ok=1" });
    expect(brevoCalls).toHaveLength(0);
    expect(otherCalls.filter((c) => c.url.includes("exp.host"))).toHaveLength(0);
  });

  it("con key pero sin NOTIFY_FROM → remitente default en código", async () => {
    clearRateLimit();
    olvidarReenvios();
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

  it("PRESERVE: la salida sigue siendo lista por comas sin espacios y Brevo recibe un destinatario por entrada", async () => {
    const { fetchFn, brevoCalls } = mockFetchRouter();
    const to = resolveNotifyTo("sanchez-arranz");
    expect(to).not.toContain(" ");
    const ok = await sendLeadNotification({
      fetchFn,
      apiKey: "k",
      from: "f@dominio.com",
      to,
      row: { nombre: "A", telefono: "123456", consent: true, clinic: "sanchez-arranz", utms: {} },
      clinic: "sanchez-arranz",
      redirect: "/gracias?lead_ok=1",
    });
    expect(ok).toEqual({ sent: true });
    const payload = JSON.parse(brevoCalls[0].init.body as string);
    expect(payload.to).toEqual([
      { email: "info@clinicasanchezarranz.com" },
      { email: "alvaro@clinicasanchezarranz.com" },
      { email: "gabch15@hotmail.com" },
      { email: "Seguimiento.leads@creativebrainly.com" },
    ]);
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
  const CLINIC_MAILBOX = "info@clinicasanchezarranz.com";
  const ALVARO_MAILBOX = "alvaro@clinicasanchezarranz.com";
  // Clínica sin buzón declarado (usa solo la base del código).
  const UNDECLARED = "template";

  it("regla: el env NUNCA quita lo declarado — clínica sin declarar + env incompleto conserva la base completa", () => {
    expect(resolveNotifyTo(UNDECLARED)).toBe(DEFAULT_NOTIFY_TO);
  });

  it("regla: env incompleto en clínica declarada → clínica(s) + base, sin duplicar gabch15", () => {
    expect(resolveNotifyTo("sanchez-arranz")).toBe(
      `${CLINIC_MAILBOX},${ALVARO_MAILBOX},${DEFAULT_NOTIFY_TO}`,
    );
  });

  it("regla: el código es la fuente de verdad — ni clínica ni base dependen del entorno", () => {
    expect(resolveNotifyTo("sanchez-arranz")).toBe(
      `${CLINIC_MAILBOX},${ALVARO_MAILBOX},${DEFAULT_NOTIFY_TO}`,
    );
    expect(resolveNotifyTo(UNDECLARED)).toBe(DEFAULT_NOTIFY_TO);
  });

  it("regla: sin env → exactamente el default del código (más el buzón de la clínica si declara)", () => {
    expect(resolveNotifyTo(UNDECLARED)).toBe(DEFAULT_NOTIFY_TO);
    expect(resolveNotifyTo("acme-dental")).toBe(DEFAULT_NOTIFY_TO);
    expect(resolveNotifyTo("sanchez-arranz")).toBe(
      `${CLINIC_MAILBOX},${ALVARO_MAILBOX},${DEFAULT_NOTIFY_TO}`,
    );
  });

  it("no duplica y mantiene el orden clínica → base, sin mirar el entorno", () => {
    expect(
      resolveNotifyTo("sanchez-arranz"),
    ).toBe(`${CLINIC_MAILBOX},${ALVARO_MAILBOX},${DEFAULT_NOTIFY_TO}`);
  });

  it("cada clínica recibe en su propio buzón, además de la base interna", () => {
    const esperado: Record<string, string[]> = {
      goi: ["info@clinicadentalgoi.es"],
      "sanchez-arranz": ["info@clinicasanchezarranz.com", "alvaro@clinicasanchezarranz.com"],
      dentalara: ["dentalara@gmx.com"],
      fades: ["fades@clinicafades.com"],
      "doctor-touron": ["clinicadoctortouron@gmail.com"],
      "trinidad-fonolla": ["info@clinicatrinidadfonolla.com"],
      "barbara-lizaur": ["recepcion@clinicadentalbarbaralizaur.com", "clinica.barbara.lizaur@gmail.com"],
    };
    for (const [clinic, mails] of Object.entries(esperado)) {
      expect(resolveNotifyTo(clinic), clinic).toBe(`${mails.join(",")},${DEFAULT_NOTIFY_TO}`);
    }
  });
});

describe("leads de prueba: no mandan correo por lead", () => {
  it("un lead marcado test NO llega a Brevo y lo dice con reason «test»", async () => {
    // Decisión del dueño (2026-11-12): las altas de prueba ya no avisan una por
    // una. La corrida entera se cuenta en UN correo de resumen
    // (`smoke/resumen.mjs`), que es quien cubre esa función. El aviso de un
    // lead real sigue siendo uno por lead (casos de arriba, intactos).
    const { fetchFn, brevoCalls } = mockFetchRouter();
    const ok = await sendLeadNotification({
      fetchFn,
      apiKey: "k",
      from: "f@dominio.com",
      to: DEFAULT_NOTIFY_TO,
      row: { nombre: "Test", telefono: "600000000", consent: true, clinic: "sanchez-arranz", utms: {}, test: true },
      clinic: "sanchez-arranz",
      redirect: "/gracias?lead_ok=1",
    });
    expect(ok).toEqual({ sent: false, reason: "test" });
    expect(brevoCalls).toHaveLength(0);
  });

  it("buildLeadPayload marca test solo con ?test=1 y no con otros valores", async () => {
    const { buildLeadPayload } = await import("../src/lib/lead");
    const base = { clinic: "goi", nombre: "Ana", telefono: "600000000", consent: true, hp: "", cookieHeader: "" };
    expect(buildLeadPayload({ ...base, query: "?test=1" }).test).toBe(true);
    expect(buildLeadPayload({ ...base, query: "?utm_source=meta&test=1" }).test).toBe(true);
    expect(buildLeadPayload({ ...base, query: "?test=0" }).test).toBeUndefined();
    expect(buildLeadPayload({ ...base, query: "" }).test).toBeUndefined();
  });

  it("validateLead propaga test a la fila (genérica y dentalara)", async () => {
    const { validateLead } = await import("../functions/api/_lib/validate");
    const goi = validateLead({ clinic: "goi", nombre: "Ana", telefono: "612345678", horario: "manana", consent: true, test: true });
    expect(goi.ok).toBe(true);
    if (goi.ok) expect(goi.row.test).toBe(true);
    const dt = validateLead({ clinic: "doctor-touron", slug: "jornada-impl-octubre", nombre: "Ana", telefono: "612345678", horario: "manana", consent: true, test: true });
    expect(dt.ok).toBe(true);
    if (dt.ok) expect(dt.row.test).toBe(true);
    const normal = validateLead({ clinic: "goi", nombre: "Ana", telefono: "612345678", horario: "manana", consent: true });
    expect(normal.ok).toBe(true);
    if (normal.ok) expect(normal.row.test).toBeUndefined();
  });
});

describe("handleLeadRequest con lead de prueba: ni correo ni buzón de cliente", () => {
  it("un lead de prueba de una clínica con buzón declarado no manda aviso", async () => {
    clearRateLimit();
    olvidarReenvios();
    const { fetchFn, brevoCalls } = mockFetchRouter();
    const res = await handleLeadRequest(
      { ...sanchez7, test: true },
      NOTIFY_ENV,
      okAdapter,
      { ip: "10.9.9.9", fetchFn },
    );
    // El lead se guarda y el píxel se dispara igual; sólo se calla el correo.
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, redirect: "/gracias?lead_ok=1" });
    expect(brevoCalls).toHaveLength(0);
  });

  it("un lead normal de la misma clínica SÍ incluye el buzón del cliente", async () => {
    clearRateLimit();
    olvidarReenvios();
    const { fetchFn, brevoCalls } = mockFetchRouter();
    const res = await handleLeadRequest(sanchez7, NOTIFY_ENV, okAdapter, { ip: "10.9.9.10", fetchFn });
    expect(res.status).toBe(200);
    const payload = JSON.parse(brevoCalls[0].init.body as string);
    expect(payload.to).toEqual([
      { email: "info@clinicasanchezarranz.com" },
      { email: "alvaro@clinicasanchezarranz.com" },
      { email: "gabch15@hotmail.com" },
      { email: "Seguimiento.leads@creativebrainly.com" },
    ]);
    expect(payload.subject).not.toContain("TEST");
  });
});

describe("reclutamiento: aviso solo a buzones internos", () => {
  // Regla: el aviso de un lead de EMPLEO va solo al equipo interno, nunca al
  // buzón de la clínica (que es la bandeja de pacientes).
  const INTERNOS = [
    { email: "gabch15@hotmail.com" },
    { email: "Seguimiento.leads@creativebrainly.com" },
  ];
  const DENTALARA_ENV: Env = { ...NOTIFY_ENV, SHEET_ID_DENTALARA: "sheet-dent" };
  const RECLUTAMIENTO_BASE = {
    clinic: "dentalara",
    nombre: "Nerea Varela",
    telefono: "600111222",
    email: "nerea@example.com",
    consent: true,
    step: 2,
    lead_id: "uuid-rrhh-1",
  };
  const comercial2 = {
    ...RECLUTAMIENTO_BASE,
    slug: "reclutamiento-comercial",
    autonomo: "Sí",
    exp_venta: "Sí",
    cierre_3k: "Sí",
    exp_dental: "Sí",
    exp_cierres: "Sí",
  };
  const tcae2 = {
    ...RECLUTAMIENTO_BASE,
    nombre: "Marta Souto",
    email: "marta@example.com",
    slug: "reclutamiento-tcae",
    titulacion: "TCAE",
    experiencia: "2 años",
    manejo_gesden: "No",
    manejo_radio: "Sí",
    manejo_esterilizacion: "Sí",
    manejo_cirugia: "No",
    manejo_orto: "No",
    apoyo_recepcion: "Sí",
  };

  it("reclutamiento-comercial (dentalara) NO incluye el buzón de la clínica", async () => {
    clearRateLimit();
    olvidarReenvios();
    const { fetchFn, brevoCalls } = mockFetchRouter();
    const res = await handleLeadRequest(comercial2, DENTALARA_ENV, okAdapter, { ip: "10.9.3.1", fetchFn });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, redirect: "/gracias-reclutamiento?lead_ok=1" });
    expect(brevoCalls).toHaveLength(1);
    const payload = JSON.parse(brevoCalls[0].init.body as string);
    expect(payload.to).toEqual(INTERNOS);
    expect(payload.to).not.toContainEqual({ email: "dentalara@gmx.com" });
  });

  it("reclutamiento-tcae (dentalara) NO incluye el buzón de la clínica", async () => {
    clearRateLimit();
    olvidarReenvios();
    const { fetchFn, brevoCalls } = mockFetchRouter();
    const res = await handleLeadRequest(tcae2, DENTALARA_ENV, okAdapter, { ip: "10.9.3.2", fetchFn });
    expect(res.status).toBe(200);
    expect(brevoCalls).toHaveLength(1);
    const payload = JSON.parse(brevoCalls[0].init.body as string);
    expect(payload.to).toEqual(INTERNOS);
    expect(payload.to).not.toContainEqual({ email: "dentalara@gmx.com" });
  });

  it("PRESERVE: un slug de paciente de la misma clínica SÍ incluye el buzón de la clínica primero", async () => {
    clearRateLimit();
    olvidarReenvios();
    const { fetchFn, brevoCalls } = mockFetchRouter();
    const res = await handleLeadRequest(
      { clinic: "dentalara", nombre: "Juan Pérez", telefono: "612345678", email: "juan@example.com", slug: "implantes", consent: true },
      DENTALARA_ENV,
      okAdapter,
      { ip: "10.9.3.3", fetchFn },
    );
    expect(res.status).toBe(200);
    expect(brevoCalls).toHaveLength(1);
    const payload = JSON.parse(brevoCalls[0].init.body as string);
    expect(payload.to).toEqual([{ email: "dentalara@gmx.com" }, ...INTERNOS]);
  });

  it("PRESERVE: un lead test de slug de paciente tampoco manda aviso", async () => {
    clearRateLimit();
    olvidarReenvios();
    const { fetchFn, brevoCalls } = mockFetchRouter();
    const res = await handleLeadRequest(
      { ...sanchez7, slug: "estetica", test: true },
      NOTIFY_ENV,
      okAdapter,
      { ip: "10.9.3.4", fetchFn },
    );
    expect(res.status).toBe(200);
    expect(brevoCalls).toHaveLength(0);
  });

  it("PRESERVE: un slug desconocido o vacío NO se trata como reclutamiento", async () => {
    clearRateLimit();
    olvidarReenvios();
    expect(isRecruitmentSlug(undefined)).toBe(false);
    expect(isRecruitmentSlug("")).toBe(false);
    expect(isRecruitmentSlug("   ")).toBe(false);
    expect(isRecruitmentSlug("implantes")).toBe(false);
    expect(isRecruitmentSlug("carmona")).toBe(false);
    expect(isRecruitmentSlug("jornada-impl-octubre")).toBe(false);
    expect(isRecruitmentSlug("otro-slug")).toBe(false);
    expect(isRecruitmentSlug("  Reclutamiento-Comercial ")).toBe(true);
    const { fetchFn, brevoCalls } = mockFetchRouter();
    const res = await handleLeadRequest(
      { ...sanchez7, clinic: "goi", slug: undefined, horario: "manana" },
      { ...NOTIFY_ENV, SHEET_ID_GOI: "sheet-goi" },
      okAdapter,
      { ip: "10.9.3.5", fetchFn },
    );
    expect(res.status).toBe(200);
    expect(brevoCalls).toHaveLength(1);
    const payload = JSON.parse(brevoCalls[0].init.body as string);
    expect(payload.to).toEqual([{ email: "info@clinicadentalgoi.es" }, ...INTERNOS]);
  });
});

describe("asunto: cada clínica tiene su emoji y código", () => {
  const casos: Array<[string, string, string]> = [
    ["sanchez-arranz", "implantes", "🔵 SA · IMP — Ana"],
    ["goi", "implantes", "🟢 GOI · IMP — Ana"],
    ["fades", "implantes", "🟠 FA · IMP — Ana"],
    ["dentalara", "implantes", "🔴 DE · IMP — Ana"],
    ["doctor-touron", "jornada-impl-octubre", "🟣 DT · JIO — Ana"],
    ["trinidad-fonolla", "implantes", "🟡 TF · IMP — Ana"],
    ["barbara-lizaur", "implantes", "🟤 BL · IMP — Ana"],
  ];

  for (const [clinic, slug, esperado] of casos) {
    it(`${clinic} → ${esperado}`, async () => {
      const { fetchFn, brevoCalls } = mockFetchRouter();
      await sendLeadNotification({
        fetchFn,
        apiKey: "k",
        from: "f@dominio.com",
        to: "t@example.com",
        row: { nombre: "Ana", telefono: "600000000", consent: true, clinic, slug, utms: {} },
        clinic,
        redirect: "/gracias?lead_ok=1",
      });
      const payload = JSON.parse(brevoCalls[0].init.body as string);
      expect(payload.subject).toBe(esperado);
    });
  }
});

/* -------------------------------------------------------------------------- *
 * KP Dental: el asunto distingue la SEDE por color, con el MISMO emoji de la
 * pestaña de la hoja donde cae el lead (`🟩 LEADS_MORATALAZ`,
 * `⭕ LEADS_AVASTURIAS`). El resto de clínicas y la pestaña `LEADS_IMPLANTES`
 * (`impl`) siguen con el emoji de siempre.
 * ------------------------------------------------------------------------ */
describe("asunto KP: cada sede lleva el emoji de su pestaña", () => {
  async function subjectForKp(row: { slug?: string; test?: boolean }): Promise<string> {
    const { fetchFn, brevoCalls } = mockFetchRouter();
    const ok = await sendLeadNotification({
      fetchFn,
      apiKey: "k",
      from: "f@dominio.com",
      to: DEFAULT_NOTIFY_TO,
      row: {
        nombre: "Ana",
        telefono: "600000000",
        consent: true,
        clinic: "kp-dental",
        slug: row.slug,
        test: row.test,
        utms: {},
      },
      clinic: "kp-dental",
      redirect: "/gracias?lead_ok=1",
    });
    expect(ok).toEqual({ sent: true });
    const payload = JSON.parse(brevoCalls[0].init.body as string);
    return payload.subject as string;
  }

  it("moratalaz → 🟩 (pestaña 🟩 LEADS_MORATALAZ), mismo código KP", async () => {
    expect(await subjectForKp({ slug: "moratalaz" })).toBe("🟩 KP · moratalaz — Ana");
  });

  it("av-asturias → ⭕ (pestaña ⭕ LEADS_AVASTURIAS), sin renombrar el slug", async () => {
    expect(await subjectForKp({ slug: "av-asturias" })).toBe("⭕ KP · av-asturias — Ana");
  });

  it("PRESERVE: impl (LEADS_IMPLANTES) sigue con ⚫", async () => {
    expect(await subjectForKp({ slug: "impl" })).toBe("⚫ KP · IMP — Ana");
  });

  it("PRESERVE: sin slug sigue con ⚫ y `general`", async () => {
    expect(await subjectForKp({})).toBe("⚫ KP · general — Ana");
  });

  it("un lead de prueba de KP tampoco manda aviso (ni moratalaz ni av-asturias)", async () => {
    for (const slug of ["moratalaz", "av-asturias"]) {
      const { fetchFn, brevoCalls } = mockFetchRouter();
      const ok = await sendLeadNotification({
        fetchFn,
        apiKey: "k",
        from: "f@dominio.com",
        to: DEFAULT_NOTIFY_TO,
        row: { nombre: "Ana", telefono: "600000000", consent: true, clinic: "kp-dental", slug, test: true, utms: {} },
        clinic: "kp-dental",
        redirect: "/gracias?lead_ok=1",
      });
      expect(ok, slug).toEqual({ sent: false, reason: "test" });
      expect(brevoCalls, slug).toHaveLength(0);
    }
  });

  it("PRESERVE: la sede de KP no cambia el emoji de ninguna otra clínica", async () => {
    const { fetchFn, brevoCalls } = mockFetchRouter();
    await sendLeadNotification({
      fetchFn,
      apiKey: "k",
      from: "f@dominio.com",
      to: "t@example.com",
      row: { nombre: "Ana", telefono: "600000000", consent: true, clinic: "goi", slug: "moratalaz", utms: {} },
      clinic: "goi",
      redirect: "/gracias?lead_ok=1",
    });
    const payload = JSON.parse(brevoCalls[0].init.body as string);
    expect(payload.subject).toBe("🟢 GOI · moratalaz — Ana");
  });
});

/* -------------------------------------------------------------------------- *
 * Rastro verificable del aviso (defecto medido el 2026-11-08: las altas de KP
 * no llegaron a Brevo y el log sólo decía `lead_notify_failed:kp-dental`, sin
 * motivo, así que no se podía distinguir "falta la clave en Pages" de "Brevo
 * rechazó el envío").
 * ------------------------------------------------------------------------ */
describe("S7 · rastro verificable cuando el aviso falla", () => {
  const kpRow = {
    nombre: "AUDIT FIX moratalaz",
    telefono: "+34600330001",
    consent: true as const,
    clinic: "kp-dental",
    slug: "moratalaz",
    utms: {},
  };

  function traces(warn: { mock: { calls: unknown[][] } }): string[] {
    return warn.mock.calls.map((args) => String(args[0]));
  }

  it("Brevo rechaza (401): el log lleva clínica y motivo exacto, sin la clave", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchFn = vi.fn(async (url: string) => {
      if (String(url).includes("api.brevo.com")) {
        return new Response(JSON.stringify({ code: "unauthorized", message: "Key not found" }), {
          status: 401,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(null, { status: 200 });
    }) as unknown as typeof fetch;

    const result = await sendLeadNotification({
      fetchFn,
      apiKey: "clave-vencida",
      from: DEFAULT_NOTIFY_FROM,
      to: "info@kpdental.es",
      row: kpRow,
      clinic: "kp-dental",
      redirect: "/gracias?lead_ok=1",
    });

    expect(result).toEqual({ sent: false, reason: "brevo_401:unauthorized" });
    expect(traces(warn)).toContain("lead_notify_failed:kp-dental:brevo_401:unauthorized");
    const detalle = warn.mock.calls.find((args) =>
      String(args[0]).startsWith("lead_notify_failed:kp-dental"),
    )?.[1];
    expect(detalle).toEqual({ slug: "moratalaz", recipients: 1 });
    // El rastro no filtra la credencial.
    expect(JSON.stringify(warn.mock.calls)).not.toContain("clave-vencida");
    warn.mockRestore();
  });

  it("un código que parece una credencial no se loguea", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchFn = vi.fn(
      async () =>
        new Response(JSON.stringify({ code: "xkeysib-abc123", message: "nope" }), {
          status: 401,
          headers: { "content-type": "application/json" },
        }),
    ) as unknown as typeof fetch;

    const result = await sendLeadNotification({
      fetchFn,
      apiKey: "clave-vencida",
      from: DEFAULT_NOTIFY_FROM,
      to: "info@kpdental.es",
      row: kpRow,
      clinic: "kp-dental",
      redirect: "/gracias?lead_ok=1",
    });

    expect(result).toEqual({ sent: false, reason: "brevo_401" });
    expect(traces(warn)).toContain("lead_notify_failed:kp-dental:brevo_401");
    expect(JSON.stringify(warn.mock.calls)).not.toContain("xkeysib");
    warn.mockRestore();
  });

  it("PRESERVE: un envío aceptado (201) no deja rastro de error", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { fetchFn } = mockFetchRouter();

    const result = await sendLeadNotification({
      fetchFn,
      apiKey: "k",
      from: DEFAULT_NOTIFY_FROM,
      to: "info@kpdental.es",
      row: kpRow,
      clinic: "kp-dental",
      redirect: "/gracias?lead_ok=1",
    });

    expect(result).toEqual({ sent: true });
    expect(traces(warn).filter((line) => line.includes("lead_notify_failed"))).toEqual([]);
    warn.mockRestore();
  });
});

/* -------------------------------------------------------------------------- *
 * `?test=1` en la URL del ENDPOINT (defecto medido en producción el
 * 2026-11-07): un alta directa a `/api/lead?test=1` salió con el asunto normal
 * (`🟢 GOI · estetica — …`) y se entregó al buzón de la clínica. El flag sólo
 * se leía de la query de la PÁGINA (`src/lib/lead.ts` → `payload.test`), así
 * que un POST al endpoint lo perdía y un lead de prueba terminaba en la
 * bandeja del cliente.
 *
 * Regla vigente (ampliada el 2026-11-12): `?test=1` en la URL del endpoint
 * marca el lead como prueba, y un lead de prueba NO manda correo: la fila se
 * escribe y el píxel se dispara igual, pero el aviso por lead se calla y la
 * corrida se cuenta en UN correo de resumen. Así un test nunca puede llegar al
 * cliente ni inundar los buzones internos.
 * ------------------------------------------------------------------------ */
describe("POST /api/lead?test=1: el flag de prueba en la URL del endpoint", () => {
  const INTERNOS = [
    { email: "gabch15@hotmail.com" },
    { email: "Seguimiento.leads@creativebrainly.com" },
  ];

  const goiLead = {
    clinic: "goi",
    slug: "estetica",
    nombre: "SONDA RUTA TEST",
    telefono: "+34600330226",
    email: "sonda.ruta@example.com",
    horario: "manana",
    consent: true,
    hp: "",
    utms: {},
  };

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

  /**
   * Seam de Sheets del adaptador GOI (nunca red real): token, fila 1 del tab
   * de campaña y fila 1 de la ingesta. Todo lo demás responde vacío. Anota las
   * escrituras (`appendsSheets`) para poder exigir que el alta SÍ escribió fila.
   */
  let appendsSheets: string[] = [];

  function stubSheets(): void {
    appendsSheets = [];
    setSheetsFetch(async (url: string, init: RequestInit = {}) => {
      if (url === "https://oauth2.googleapis.com/token") return jsonResponse({ access_token: "tok" });
      if (init.method && init.method !== "GET") {
        appendsSheets.push(String(init.body ?? ""));
        return jsonResponse({});
      }
      const decoded = decodeURIComponent(url);
      if (decoded.includes(`'${GOI_SHEET_TAB_ESTETICA}'`)) return jsonResponse({ values: [GOI_SHEET_HEADER] });
      if (decoded.includes(`'${goiIngestaTab()}'`)) return jsonResponse({ values: [goiIngestaHeader()] });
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

  /** Corre el POST real de la ruta Astro (la que sirve producción). */
  async function postRoute(
    url: string,
    body: unknown,
    ip: string,
  ): Promise<{ status: number; json: unknown; brevoCalls: SeenCall[] }> {
    clearRateLimit();
    olvidarReenvios();
    const { fetchFn, brevoCalls } = mockFetchRouter();
    vi.stubGlobal("fetch", fetchFn);
    stubSheets();
    try {
      const res = await POST(
        routeCtx(url, body, ip, { ...RUNTIME_ENV, GOOGLE_SA_JSON: await ephemeralSaJson() }),
      );
      return { status: res.status, json: await res.json(), brevoCalls };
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

  it("un alta a /api/lead?test=1 escribe la fila y NO manda aviso (lo cubre el resumen)", async () => {
    const { status, json, brevoCalls } = await postRoute(
      "https://goi.publiparadentistas.com/api/lead?test=1",
      goiLead,
      "203.0.113.21",
    );

    expect(status).toBe(200);
    expect(json).toEqual({ ok: true, redirect: "/gracias?lead_ok=1" });
    // La fila se sigue escribiendo: sólo se calla el correo.
    expect(appendsSheets.length).toBeGreaterThan(0);
    expect(appendsSheets.join("\n")).toContain("SONDA RUTA TEST");
    // Ningún POST a Brevo: el aviso de un lead de prueba no existe, la corrida
    // se cuenta en el correo de resumen.
    expect(brevoCalls).toHaveLength(0);
  });

  it("un valor distinto de 1 no marca el lead como prueba (?test=0)", async () => {
    const { status, brevoCalls } = await postRoute(
      "https://goi.publiparadentistas.com/api/lead?test=0",
      goiLead,
      "203.0.113.22",
    );

    expect(status).toBe(200);
    const payload = JSON.parse(String(brevoCalls[0].init.body)) as {
      subject: string;
      to: Array<{ email: string }>;
    };
    expect(payload.subject).toBe("🟢 GOI · estetica — SONDA RUTA TEST");
    expect(payload.to.map((r) => r.email.toLowerCase())).toContain("info@clinicadentalgoi.es");
  });

  it("PRESERVE: un alta normal (sin la query) sigue llegando a la clínica y sin prefijo", async () => {
    const { status, brevoCalls } = await postRoute(
      "https://goi.publiparadentistas.com/api/lead",
      goiLead,
      "203.0.113.23",
    );

    expect(status).toBe(200);
    const payload = JSON.parse(String(brevoCalls[0].init.body)) as {
      subject: string;
      to: Array<{ email: string }>;
    };
    expect(payload.subject.startsWith("🧪 TEST · ")).toBe(false);
    expect(payload.to.map((r) => r.email.toLowerCase())).toContain("info@clinicadentalgoi.es");
  });
});
