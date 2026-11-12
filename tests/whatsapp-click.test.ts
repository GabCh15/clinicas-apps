/**
 * S22 · Aviso por correo cuando alguien pulsa un botón de WhatsApp, en todas
 * las clínicas.
 *
 * Reglas del dueño: "requiero agregar notificación de clic en botón WhatsApp a
 * todas las clínicas". El correo va SOLO a los buzones internos, no lleva datos
 * personales (no hay formulario de por medio) y se limita a un aviso por minuto
 * por clínica+landing para que una campaña con muchos clics no inunde el buzón.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  WHATSAPP_CLICK_PATH,
  WHATSAPP_THROTTLE_MS,
  clearWhatsAppClickThrottle,
  handleWhatsAppClick,
} from "../functions/api/whatsapp-click";
import {
  DEFAULT_NOTIFY_TO,
  sendWhatsAppClickNotification,
  whatsappClickSubjectFor,
} from "../functions/api/_lib/notify";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

const ENV = {
  BREVO_API_KEY: "brevo_test_key",
  NOTIFY_FROM: "Clinica <leads@tudominio.com>",
};

const INTERNAL_ONLY = [
  { email: "gabch15@hotmail.com" },
  { email: "Seguimiento.leads@creativebrainly.com" },
];

interface SeenCall {
  url: string;
  init: RequestInit;
}

function mockBrevo(opts: { status?: number } = {}) {
  const calls: SeenCall[] = [];
  const fetchFn = vi.fn(async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    const status = opts.status ?? 201;
    return { ok: status >= 200 && status < 300, status } as Response;
  });
  return { fetchFn: fetchFn as unknown as typeof fetch, calls };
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
  utms: { utm_source: "meta", utm_medium: "paid_social", utm_campaign: "noviembre" },
  referrer: "https://l.instagram.com/",
};

let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  clearWhatsAppClickThrottle();
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  warn.mockRestore();
  clearWhatsAppClickThrottle();
});

function warnedWith(fragment: string): boolean {
  return warn.mock.calls.some((call) => call.some((arg) => String(arg).includes(fragment)));
}

describe("S22 · endpoint de clic en WhatsApp", () => {
  it("clínica válida: avisa por Brevo y responde 200 { ok: true }", async () => {
    const { fetchFn, calls } = mockBrevo();
    const res = await handleWhatsAppClick(clickRequest(sanchezClick), ENV, {
      fetchFn,
      now: new Date("2026-11-12T17:04:00Z"),
    });

    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, sent: true });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.brevo.com/v3/smtp/email");
    expect(calls[0].init.method).toBe("POST");
    expect((calls[0].init.headers as Record<string, string>)["api-key"]).toBe("brevo_test_key");
  });

  it("el correo va SÓLO a los buzones internos, nunca al de la clínica", async () => {
    const { fetchFn, calls } = mockBrevo();
    await handleWhatsAppClick(clickRequest(sanchezClick), ENV, { fetchFn });
    const payload = JSON.parse(calls[0].init.body as string);

    // sanchez-arranz declara dos buzones de clínica para los leads: el clic de
    // WhatsApp NO los usa (decisión del dueño para S22).
    expect(payload.to).toEqual(INTERNAL_ONLY);
    expect(payload.to.map((r: { email: string }) => r.email)).not.toContain(
      "info@clinicasanchezarranz.com",
    );
    expect(payload.to.map((r: { email: string }) => r.email).sort()).toEqual(
      DEFAULT_NOTIFY_TO.split(",")
        .map((s) => s.trim())
        .sort(),
    );
    expect(payload.sender).toEqual({ email: "Clinica <leads@tudominio.com>" });
  });

  it("asunto: 📱 WhatsApp · código de la clínica · slug", async () => {
    const { fetchFn, calls } = mockBrevo();
    await handleWhatsAppClick(clickRequest(sanchezClick), ENV, { fetchFn });
    expect(JSON.parse(calls[0].init.body as string).subject).toBe(
      "📱 WhatsApp · 🔵 SA · implantes",
    );
    expect(whatsappClickSubjectFor("goi", "estetica")).toBe("📱 WhatsApp · 🟢 GOI · estetica");
    // La sede de KP conserva el emoji que ya usa el repo en los leads.
    expect(whatsappClickSubjectFor("kp-dental", "moratalaz")).toBe(
      "📱 WhatsApp · 🟩 KP · moratalaz",
    );
    // Clínica sin código declarado: conserva el emoji de reserva del repo
    // (`⚪`, el mismo de los leads) y su nombre tal cual, sin inventar códigos.
    expect(whatsappClickSubjectFor("clinica-nueva", "landing-x")).toBe(
      "📱 WhatsApp · ⚪ clinica-nueva · landing-x",
    );
    // Sin slug: la landing queda como `general`, nunca un hueco vacío.
    expect(whatsappClickSubjectFor("goi", "")).toBe("📱 WhatsApp · 🟢 GOI · general");
  });

  it("cuerpo: fecha de Madrid, clínica, landing, UTMs y referrer, sin PII", async () => {
    const { fetchFn, calls } = mockBrevo();
    await handleWhatsAppClick(clickRequest(sanchezClick), ENV, {
      fetchFn,
      now: new Date("2026-11-12T17:04:00Z"),
    });
    const text: string = JSON.parse(calls[0].init.body as string).textContent;

    expect(text).toContain("Fecha: 12/11/2026 18:04 (Madrid)");
    expect(text).toContain("Clínica: sanchez-arranz");
    expect(text).toContain("Landing: /implantes?utm_source=meta");
    expect(text).toContain("utm_source=meta");
    expect(text).toContain("utm_medium=paid_social");
    expect(text).toContain("utm_campaign=noviembre");
    expect(text).toContain("Referrer: https://l.instagram.com/");
    // No hay formulario: el correo no inventa nombre, teléfono ni email.
    expect(text).not.toContain("Nombre:");
    expect(text).not.toContain("Teléfono:");
    expect(text).not.toContain("Email:");
  });

  it("el referrer puede llegar por cabecera cuando el cuerpo no lo trae", async () => {
    const { fetchFn, calls } = mockBrevo();
    await handleWhatsAppClick(
      clickRequest({ clinic: "goi", slug: "peques", landing: "/peques" }, {
        headers: { "Content-Type": "application/json", Referer: "https://www.google.com/" },
      }),
      ENV,
      { fetchFn },
    );
    expect(JSON.parse(calls[0].init.body as string).textContent).toContain(
      "Referrer: https://www.google.com/",
    );
  });

  it("clínica desconocida: 200 con { ok: false }, sin correo y con rastro", async () => {
    const { fetchFn, calls } = mockBrevo();
    const res = await handleWhatsAppClick(
      clickRequest({ clinic: "clinica-inventada", slug: "landing" }),
      ENV,
      { fetchFn },
    );

    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: false, error: "unknown_clinic" });
    expect(calls).toHaveLength(0);
    expect(warnedWith("whatsapp_click_rejected:unknown_clinic")).toBe(true);
  });

  it("cuerpo inválido o vacío: 200 con { ok: false }, sin correo y con rastro", async () => {
    const { fetchFn, calls } = mockBrevo();
    const broken = await handleWhatsAppClick(clickRequest("{esto no es json"), ENV, { fetchFn });
    const empty = await handleWhatsAppClick(clickRequest(""), ENV, { fetchFn });

    expect(broken.status).toBe(200);
    expect(broken.json).toEqual({ ok: false, error: "invalid_body" });
    expect(empty.status).toBe(200);
    expect(empty.json).toEqual({ ok: false, error: "invalid_body" });
    expect(calls).toHaveLength(0);
    expect(warnedWith("whatsapp_click_rejected:invalid_body")).toBe(true);
  });

  it("acepta el POST de un beacon (cuerpo text/plain con JSON)", async () => {
    const { fetchFn, calls } = mockBrevo();
    const res = await handleWhatsAppClick(
      clickRequest(JSON.stringify({ clinic: "goi", slug: "peques", landing: "/peques" }), {
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
      }),
      ENV,
      { fetchFn },
    );

    expect(res.json).toEqual({ ok: true, sent: true });
    expect(calls).toHaveLength(1);
  });

  it("throttle: un aviso por minuto por clinic+slug, el resto { ok: true, throttled: true }", async () => {
    const { fetchFn, calls } = mockBrevo();
    const t0 = new Date("2026-11-12T17:00:00Z");
    const at = (ms: number) => new Date(t0.getTime() + ms);

    expect(WHATSAPP_THROTTLE_MS).toBe(60_000);

    const first = await handleWhatsAppClick(clickRequest(sanchezClick), ENV, { fetchFn, now: t0 });
    const second = await handleWhatsAppClick(clickRequest(sanchezClick), ENV, {
      fetchFn,
      now: at(30_000),
    });

    expect(first.json).toEqual({ ok: true, sent: true });
    expect(second.status).toBe(200);
    expect(second.json).toEqual({ ok: true, throttled: true });
    expect(calls).toHaveLength(1);

    // Otra landing de la misma clínica NO está frenada.
    const otherSlug = await handleWhatsAppClick(
      clickRequest({ ...sanchezClick, slug: "vuelta-cole" }),
      ENV,
      { fetchFn, now: at(30_000) },
    );
    expect(otherSlug.json).toEqual({ ok: true, sent: true });
    expect(calls).toHaveLength(2);

    // La misma landing de otra clínica tampoco.
    const otherClinic = await handleWhatsAppClick(
      clickRequest({ ...sanchezClick, clinic: "goi" }),
      ENV,
      { fetchFn, now: at(30_000) },
    );
    expect(otherClinic.json).toEqual({ ok: true, sent: true });
    expect(calls).toHaveLength(3);

    // Pasado el minuto, la landing vuelve a avisar.
    const again = await handleWhatsAppClick(clickRequest(sanchezClick), ENV, {
      fetchFn,
      now: at(60_001),
    });
    expect(again.json).toEqual({ ok: true, sent: true });
    expect(calls).toHaveLength(4);
  });

  it("sin BREVO_API_KEY: no rompe, responde 200 y deja rastro", async () => {
    const { fetchFn, calls } = mockBrevo();
    const res = await handleWhatsAppClick(clickRequest(sanchezClick), {}, { fetchFn });

    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, sent: false });
    expect(calls).toHaveLength(0);
    expect(warnedWith("whatsapp_click_notify_skipped_no_brevo_key:sanchez-arranz:implantes")).toBe(
      true,
    );
  });

  it("SHEETS_MOCK=1 (dev/e2e): no manda correo real y lo registra", async () => {
    const { fetchFn, calls } = mockBrevo();
    const res = await handleWhatsAppClick(clickRequest(sanchezClick), { ...ENV, SHEETS_MOCK: "1" }, {
      fetchFn,
    });

    expect(res.json).toEqual({ ok: true, sent: false });
    expect(calls).toHaveLength(0);
    expect(warnedWith("whatsapp_click_notify_skipped_mock:sanchez-arranz:implantes")).toBe(true);
  });

  it("un fallo de Brevo no lanza: 200, sin correo y con rastro", async () => {
    const { fetchFn } = mockBrevo({ status: 500 });
    const res = await handleWhatsAppClick(clickRequest(sanchezClick), ENV, { fetchFn });

    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, sent: false });
    expect(warnedWith("whatsapp_notify_failed:sanchez-arranz:implantes")).toBe(true);
  });
});

describe("S22 · cliente Brevo compartido con los leads", () => {
  it("sendWhatsAppClickNotification devuelve sent:true cuando Brevo acepta (201)", async () => {
    const { fetchFn, calls } = mockBrevo();
    const result = await sendWhatsAppClickNotification({
      fetchFn,
      apiKey: "k",
      from: "lead@example.com",
      clinic: "goi",
      slug: "estetica",
      landing: "/estetica",
      utms: { utm_source: "meta" },
      referrer: "",
      now: new Date("2026-11-12T17:04:00Z"),
    });

    expect(result).toEqual({ sent: true });
    const payload = JSON.parse(calls[0].init.body as string);
    expect(payload.subject).toBe("📱 WhatsApp · 🟢 GOI · estetica");
    expect(payload.textContent).toContain("Clínica: goi");
    expect(payload.textContent).not.toContain("Nombre:");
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
