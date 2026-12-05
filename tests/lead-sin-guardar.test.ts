/**
 * Lead que NO se pudo guardar: la copia de emergencia.
 *
 * Decisión del dueño: se perdió un lead en Lahera porque, cuando la hoja falla,
 * no queda copia en ningún sitio. La copia tiene que ser obtenible A MANO (leer
 * el log o el correo); no hay comando de reimportación.
 *
 * Reglas que fijan estas pruebas:
 * - El fallo deja SIEMPRE una línea de log con el marcador `LEAD_SIN_GUARDAR` y
 *   el lead completo en JSON de una línea (nombre, teléfono, email y los campos
 *   del flujo), sin tokens de clic de Meta.
 * - Además sale un correo interno con asunto `⚠️ LEAD SIN GUARDAR — …` y cuerpo
 *   `clave: valor`, SOLO a los buzones internos: el de la clínica no recibe nada.
 * - El paciente no ve un error: 200 con la misma página de gracias pero SIN
 *   `lead_ok=1`, para no contar una conversión de un lead que no se guardó (el
 *   mismo criterio que ya usa el spam).
 * - Si Brevo falla, la respuesta no cambia: se anota y se sigue.
 * - Si el guardado va bien, no hay ni log ni correo extra.
 *
 * El fetch está simulado: ninguna prueba toca Brevo ni una hoja real.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearRateLimit, handleLeadRequest, olvidarReenvios } from "../functions/api/lead";
import { DEFAULT_NOTIFY_TO, LEAD_SIN_GUARDAR } from "../functions/api/_lib/notify";
import { nombreClinica } from "../functions/api/_lib/leadEmail";
import type { Env, LeadAdapter } from "../functions/api/adapters/base";

const BASE_ENV: Env = {
  CLINIC: "lahera-dental",
  SHEET_ID_LAHERA_DENTAL: "hoja-de-pruebas",
  BREVO_API_KEY: "brevo_test_key",
};

/** Alta real de `/impl` de Laheradental (un paso, sin horario). */
const LEAD = {
  clinic: "lahera-dental",
  slug: "impl",
  step: 1,
  nombre: "Ana Pérez",
  telefono: "+34619181532",
  email: "ana@example.com",
  consulta: "implantes",
  consent: true as const,
  hp: "",
  utms: { utm_source: "meta", utm_campaign: "120250361176390097" },
};

/** El mismo paciente, en una clínica que SÍ tiene buzón declarado. */
const LEAD_GOI = {
  ...LEAD,
  clinic: "goi",
  slug: "implantes",
  nombre: "María López",
  telefono: "+34612345678",
  email: "maria@example.com",
  consulta: "",
  horario: "tarde",
  utms: { utm_source: "meta" },
};

const GOI_ENV: Env = {
  CLINIC: "goi",
  SHEET_ID_GOI: "hoja-de-pruebas",
  BREVO_API_KEY: "brevo_test_key",
};

/** Guardado roto sin código clasificado: el caso "no sé qué pasó". */
const falloGenerico: LeadAdapter = {
  async persistLead() {
    throw new Error("append roto");
  },
};

/** Guardado roto con código de Google: hoy responde 502 (contrato anterior). */
const falloSheets: LeadAdapter = {
  async persistLead() {
    throw new Error("sheets_append_failed:503");
  },
};

const guardaBien: LeadAdapter = {
  async persistLead() {
    return { id: "uuid-lahera-1" };
  },
};

interface BrevoCall {
  url: string;
  payload: {
    to: Array<{ email: string }>;
    sender: { email: string };
    subject: string;
    textContent: string;
    htmlContent?: string;
  };
}

function mockBrevo(status = 201) {
  const calls: BrevoCall[] = [];
  const fetchFn = vi.fn(async (url: string, init: RequestInit = {}) => {
    calls.push({ url, payload: JSON.parse(String(init.body ?? "{}")) });
    return { ok: status >= 200 && status < 300, status } as Response;
  });
  return { fetchFn: fetchFn as unknown as typeof fetch, calls };
}

let errorSpy: ReturnType<typeof vi.spyOn>;
let warnSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  clearRateLimit();
  olvidarReenvios();
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  errorSpy.mockRestore();
  warnSpy.mockRestore();
});

/** Las líneas de emergencia escritas en el log (debe haber exactamente una). */
function lineasDeEmergencia(): string[] {
  const prefijo = `${LEAD_SIN_GUARDAR} `;
  return errorSpy.mock.calls
    .map((call) => call[0])
    .filter((arg): arg is string => typeof arg === "string" && arg.startsWith(prefijo));
}

describe("lead sin guardar · copia de emergencia", () => {
  it("(a) el guardado falla → log con el marcador y TODOS los datos del lead", async () => {
    const { fetchFn } = mockBrevo();
    const res = await handleLeadRequest(LEAD, BASE_ENV, falloGenerico, {
      ip: "10.40.0.1",
      fetchFn,
    });

    const lineas = lineasDeEmergencia();
    expect(lineas).toHaveLength(1);
    const linea = lineas[0];
    // Una sola línea de log: se puede copiar entera de los logs de Pages.
    expect(linea.split("\n")).toHaveLength(1);
    expect(linea.startsWith(`${LEAD_SIN_GUARDAR} {`)).toBe(true);

    const payload = JSON.parse(linea.slice(LEAD_SIN_GUARDAR.length + 1)) as {
      clinic: string;
      slug: string;
      step: number;
      lead_id: string;
      datos: Record<string, unknown>;
      error: string;
    };
    expect(Object.keys(payload)).toEqual(["clinic", "slug", "step", "lead_id", "datos", "error"]);
    expect(payload.clinic).toBe("lahera-dental");
    expect(payload.slug).toBe("impl");
    expect(payload.step).toBe(1);
    expect(payload.error).toBe("append roto");
    // Datos del paciente y del flujo, sin secretos ni tokens.
    expect(payload.datos.nombre).toBe("Ana Pérez");
    expect(payload.datos.telefono).toBe("+34619181532");
    expect(payload.datos.email).toBe("ana@example.com");
    expect(payload.datos.consulta).toBe("implantes");
    expect(payload.datos.utm_source).toBe("meta");
    expect(payload.datos.utm_campaign).toBe("120250361176390097");
    expect(payload.datos.consent).toBeUndefined();
    expect(JSON.stringify(payload)).not.toContain("brevo_test_key");

    expect(res.status).toBe(200);
  });

  it("(b) el correo va SÓLO a los internos y lleva los datos copiables", async () => {
    const { fetchFn, calls } = mockBrevo();
    await handleLeadRequest(LEAD_GOI, GOI_ENV, falloGenerico, {
      ip: "10.40.0.2",
      fetchFn,
    });

    expect(calls).toHaveLength(1);
    const { url, payload } = calls[0];
    expect(url).toBe("https://api.brevo.com/v3/smtp/email");
    // SOLO internos: el buzón de la clínica (goi → info@clinicadentalgoi.es)
    // no aparece ni como destinatario ni en copia.
    const internos = DEFAULT_NOTIFY_TO.split(",").map((s) => s.trim());
    expect(payload.to.map((d) => d.email)).toEqual(internos);
    expect(JSON.stringify(payload)).not.toContain("info@clinicadentalgoi.es");
    expect(payload.subject).toBe(
      `⚠️ LEAD SIN GUARDAR — ${nombreClinica("goi")} — María López`,
    );
    // Cuerpo `clave: valor` en texto, sin HTML que estorbe al copiar.
    expect(payload.htmlContent).toBeUndefined();
    expect(payload.textContent).toContain("Nombre: María López");
    expect(payload.textContent).toContain("Teléfono: +34612345678");
    expect(payload.textContent).toContain("Email: maria@example.com");
    expect(payload.textContent).toContain("Clínica: goi");
    expect(payload.textContent).toContain("Slug: implantes");
    expect(payload.textContent).toContain("Paso: 1");
    expect(payload.textContent).toContain("Error: append roto");
    expect(payload.textContent).toContain("utm_source: meta");
    expect(payload.textContent).not.toContain("<");
  });

  it("(c) el paciente recibe 200 con la página de gracias SIN lead_ok=1", async () => {
    const { fetchFn } = mockBrevo();
    const res = await handleLeadRequest(LEAD, BASE_ENV, falloGenerico, {
      ip: "10.40.0.3",
      fetchFn,
    });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, redirect: "/gracias" });
    expect(JSON.stringify(res.json)).not.toContain("lead_ok=1");
    // Nada de PII en la respuesta: el paciente no ve sus datos ni el error.
    expect(JSON.stringify(res.json)).not.toContain("Ana");
    expect(JSON.stringify(res.json)).not.toContain("append roto");
  });

  it("(d) el guardado va bien → ni log de emergencia ni correo extra", async () => {
    const { fetchFn, calls } = mockBrevo();
    const res = await handleLeadRequest(LEAD, BASE_ENV, guardaBien, {
      ip: "10.40.0.4",
      fetchFn,
    });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, lead_id: "uuid-lahera-1" });
    expect(lineasDeEmergencia()).toHaveLength(0);
    // El aviso normal del lead sí sale (una vez) y NO es el de emergencia.
    expect(calls).toHaveLength(1);
    expect(calls[0].payload.subject).not.toContain("LEAD SIN GUARDAR");
    expect(calls[0].payload.subject).toBe("🔶 LH · IMP — Ana Pérez");
  });

  it("(e) si Brevo falla, la respuesta sigue siendo 200 y el log se escribe", async () => {
    const { fetchFn, calls } = mockBrevo(500);
    const res = await handleLeadRequest(LEAD, BASE_ENV, falloGenerico, {
      ip: "10.40.0.5",
      fetchFn,
    });
    expect(calls).toHaveLength(1);
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, redirect: "/gracias" });
    expect(lineasDeEmergencia()).toHaveLength(1);
    // El fallo del correo de emergencia deja rastro y no tumba la respuesta.
    const fallidos = errorSpy.mock.calls
      .map((call) => call[0])
      .filter((arg): arg is string => typeof arg === "string" && arg.startsWith("lead_sin_guardar_aviso_fallido:"));
    expect(fallidos).toHaveLength(1);
  });

  // PRESERVE: el contrato anterior de los códigos clasificados no cambia, y la
  // copia de emergencia sale igual (es lo que evita perder el lead).
  it("(f) sheets_* sigue respondiendo 502 y deja la copia de emergencia", async () => {
    const { fetchFn, calls } = mockBrevo();
    const res = await handleLeadRequest(LEAD, BASE_ENV, falloSheets, {
      ip: "10.40.0.6",
      fetchFn,
    });
    expect(res.status).toBe(502);
    expect(res.json).toEqual({ ok: false, error: "sheets_append_failed:503" });
    expect(lineasDeEmergencia()).toHaveLength(1);
    expect(calls).toHaveLength(1);
    expect(calls[0].payload.subject).toContain("LEAD SIN GUARDAR");
  });

  // PRESERVE: sin clave de Brevo no hay correo, pero el log (la copia que
  // siempre queda) se escribe igual y la respuesta no cambia.
  it("(g) sin BREVO_API_KEY queda el log y la respuesta no cambia", async () => {
    const { fetchFn, calls } = mockBrevo();
    const res = await handleLeadRequest(
      LEAD,
      { CLINIC: "lahera-dental", SHEET_ID_LAHERA_DENTAL: "hoja-de-pruebas" },
      falloGenerico,
      { ip: "10.40.0.7", fetchFn },
    );
    expect(calls).toHaveLength(0);
    expect(lineasDeEmergencia()).toHaveLength(1);
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, redirect: "/gracias" });
  });
});
