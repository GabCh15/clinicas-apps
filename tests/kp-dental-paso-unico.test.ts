/**
 * KP Dental · formulario de UN paso en las dos sedes (S20).
 *
 * El dueño aprobó simplificar las landings de KP ("Sí, para moratalaz y av
 * asturias de kp, ambas landings"): nombre, teléfono, email opcional y el texto
 * informativo de consentimiento. Se van el campo de texto libre, el horario y
 * el temporizador de 5 s que redirigía a `/gracias-2` mientras la persona
 * escribía el segundo paso clínico. Moratalaz añade ahora un segundo paso
 * visual con radios cerrados de financiación en el mismo POST; Avenida de
 * Asturias conserva el formulario mínimo.
 *
 * Lo que se fija aquí es el efecto que importa en producción: el alta de KP se
 * guarda y se avisa en UNA sola petición, sin `horario` obligatorio ni una
 * segunda escritura parcial del lead.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { validateLead } from "../functions/api/_lib/validate";
import { handleLeadRequest, olvidarReenvios } from "../functions/api/lead";
import type { Env, LeadAdapter } from "../functions/api/adapters/base";

// La memoria de reenvíos vive en el proceso: sin esto, un test silencia al siguiente.
beforeEach(() => {
  olvidarReenvios();
});

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

/** Alta mínima del formulario de un paso: sin horario y sin situación. */
const ALTA = {
  clinic: "kp-dental",
  nombre: "Olha",
  telefono: "600111222",
  consent: true,
} as const;

describe("S20 · el alta de KP se acepta en un solo paso", () => {
  for (const slug of ["moratalaz", "av-asturias"]) {
    it(`/  ${slug}: sin horario ni situación`, () => {
      const result = validateLead({ ...ALTA, slug });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.row.horario).toBeUndefined();
      expect(result.row.situacion).toBeUndefined();
      expect(result.row.step).toBeUndefined();
      expect(result.row.slug).toBe(slug);
    });

    it(`/  ${slug}: el email sigue siendo opcional`, () => {
      expect(validateLead({ ...ALTA, slug }).ok).toBe(true);
      expect(validateLead({ ...ALTA, slug, email: "" }).ok).toBe(true);
      expect(validateLead({ ...ALTA, slug, email: "ana@example.com" }).ok).toBe(true);
      // Y sigue validándose cuando viene.
      expect(validateLead({ ...ALTA, slug, email: "ana@" })).toEqual({
        ok: false,
        error: "invalid_email",
      });
    });
  }

  it("las dos sedes guardan y avisan en UNA sola petición", async () => {
    for (const slug of ["moratalaz", "av-asturias"]) {
      const saved: unknown[] = [];
      const adapter: LeadAdapter = {
        async persistLead(row) {
          saved.push(row);
          return undefined;
        },
      };
      const brevo: Array<{ url: string; init: RequestInit }> = [];
      const fetchFn = (async (url: string, init: RequestInit = {}) => {
        if (String(url).includes("api.brevo.com")) {
          brevo.push({ url: String(url), init });
          return new Response(null, { status: 201 });
        }
        return new Response(null, { status: 204 });
      }) as unknown as typeof fetch;
      const env = { BREVO_API_KEY: "brevo-test", SHEETS_MOCK: "" } as unknown as Env;

      const res = await handleLeadRequest({ ...ALTA, slug }, env, adapter, { fetchFn });

      // Una petición, un alta, un redirect: nada de `lead_id` de paso 1.
      expect(res).toEqual({ status: 200, json: { ok: true, redirect: "/gracias?lead_ok=1" } });
      expect(saved).toHaveLength(1);
      expect(brevo).toHaveLength(1);
      const body = JSON.parse(String(brevo[0].init.body)) as {
        to: Array<{ email: string }>;
        textContent: string;
      };
      expect(body.to.map((r) => r.email)).toContain("info@kpdental.es");
      expect(body.textContent).toContain("Olha");
      expect(body.textContent).toContain("600111222");
    }
  });

  it("un teléfono inválido no guarda ni avisa", async () => {
    let persisted = 0;
    let notified = 0;
    const adapter: LeadAdapter = {
      async persistLead() {
        persisted += 1;
        return undefined;
      },
    };
    const fetchFn = (async () => {
      notified += 1;
      return new Response(null, { status: 201 });
    }) as unknown as typeof fetch;

    const res = await handleLeadRequest(
      { ...ALTA, slug: "moratalaz", telefono: "abc" },
      { BREVO_API_KEY: "brevo-test" } as unknown as Env,
      adapter,
      { fetchFn },
    );

    expect(res).toEqual({ status: 400, json: { ok: false, error: "invalid_telefono" } });
    expect(persisted).toBe(0);
    expect(notified).toBe(0);
  });
});

describe("S20 · el formulario de KP guarda el lead en una sola petición", () => {
  const form = read("src/components/FormLeadKp.astro");

  it("pide nombre, teléfono, email opcional y el consentimiento informativo", () => {
    for (const name of ["nombre", "telefono", "email", "consent", "hp"]) {
      expect(form).toContain(`name="${name}"`);
    }
    expect(form).toMatch(/name="telefono"[\s\S]*?required/);
    // El consentimiento es el texto informativo con el hidden, no un checkbox.
    expect(form).toContain('<input name="consent" type="hidden" value="on" />');
    expect(form).not.toContain('type="checkbox"');
    // Email opcional: sin required.
    const email = /name="email"[\s\S]*?\/>/.exec(form)?.[0] ?? "";
    expect(email).not.toContain("required");
  });

  it("no tiene texto libre ni horario; la financiación usa un segundo paso de radios cerrados", () => {
    expect(form).not.toContain("<textarea");
    expect(form).not.toContain('name="situacion"');
    expect(form).not.toContain('name="horario"');
    expect(form).toContain('name="nomina"');
    expect(form).toContain('name="forma_pago"');
    expect(form).toContain('name="cuota_mensual"');
    expect(form).toContain("financingQuestions &&");
    expect(form).toContain("data-kp-financing-step");
    expect(form).toContain('form.dataset.step !== "financing"');
    expect(form).not.toContain('name="lead_id"');
    expect(form.toLowerCase()).not.toContain("<select");
    // Los nombres que viajan al backend son una lista cerrada.
    const names = [...form.matchAll(/name="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(names)).toEqual(
      new Set(["nombre", "telefono", "email", "nomina", "forma_pago", "cuota_mensual", "consent", "hp"]),
    );
  });

  it("no queda temporizador y el destino de gracias lo decide el servidor", () => {
    // El segundo paso vive en un componente compartido; la página sólo le
    // pasa los datos de la sede.
    const financing = read("src/components/FinanciacionKp.astro") + read("src/pages/moratalaz-financiacion.astro");
    expect(form).not.toContain("setTimeout");
    expect(form).not.toContain("clearTimeout");
    expect(form).not.toContain("KP_INCOMPLETE_STEP");
    expect(form).not.toContain("startIncompleteStepTimer");
    expect(financing).not.toContain('objetivo === "me-quedo" || formaPago === "ahora-no"');
    expect(financing).not.toContain('"/gracias-2?lead_ok=1"');
    expect(financing).toContain('window.location.href = body.redirect');
    expect(form).not.toContain('data-progressive');
    expect(form).not.toContain("kp-progressive");
    // El archivo que sostenía la espera, y su test, ya no existen.
    expect(existsSync(join(root, "src/lib/kp-progressive.ts"))).toBe(false);
    expect(existsSync(join(root, "src/lib/kp-progressive.test.ts"))).toBe(false);
  });

  it("Moratalaz guarda el contacto al continuar y completa la financiación después", () => {
    // El segundo paso vive en un componente compartido; la página sólo le
    // pasa los datos de la sede.
    const financing = read("src/components/FinanciacionKp.astro") + read("src/pages/moratalaz-financiacion.astro");
    expect(financing).toContain('fetch("/api/lead"');
    expect(financing).toContain('body.redirect ?? "/gracias?lead_ok=1"');
    // Paso 1: el contacto se guarda ANTES de navegar, para poder llamar
    // aunque la persona abandone en la pantalla de financiación.
    expect(form).toContain('financingPath = "/moratalaz-financiacion"');
    expect(form).toContain('window.location.href = form.dataset.financingPath ?? "/moratalaz-financiacion"');
    expect(form).toContain("step: 1");
    // Paso 2: el envío final actualiza esa fila, no crea otra.
    expect(form).toContain("step: 2");
  });
});

describe("S20 · las dos landings siguen igual, sin formulario progresivo", () => {
  for (const file of ["src/pages/moratalaz.astro", "src/pages/av-asturias.astro"]) {
    it(`/  ${file}`, () => {
      const page = read(file);
      expect(page).not.toContain("progressive");
      expect(page).not.toContain("consentMode");
      // El CTA aprobado es «Enviar» con flecha, y los campos usan las etiquetas
      // cortas en mayúsculas en todas las instancias compartidas.
      expect(page).toContain('submitLabel: "Enviar"');
      expect(page).toContain('submitIcon: "send"');
      expect(page).toContain('namePlaceholder: "TU NOMBRE"');
      expect(page).toContain('phonePlaceholder: "TELÉFONO"');
      expect(page).toContain('emailPlaceholder: "EMAIL (opcional)"');
      expect(page.match(/<FormLeadKp\b/g)).toHaveLength(4);
      // Las dos sedes de KP tienen el segundo paso de financiación; cada una
      // con su propia página y su propia clave de sesión.
      expect(page).toContain("financingQuestions: true");
      if (file.endsWith("av-asturias.astro")) {
        expect(page).toContain('financingPath: "/av-asturias-financiacion"');
        expect(page).toContain('financingStorageKey: "kp_av-asturias_contact"');
      } else {
        expect(page).not.toContain("financingPath:");
      }
    });
  }
});

describe("S20 · estado de carga del botón", () => {
  const form = read("src/components/FormLeadKp.astro");

  it("bloquea el botón mientras envía para no duplicar el alta", () => {
    expect(form).toContain("data-kp-lead-submit");
    expect(form).toContain("boton.disabled = activo");
    expect(form).toMatch(/if \(boton\?\.disabled\) return;/);
  });

  it("avisa de que está enviando y lo devuelve a su texto si algo falla", () => {
    expect(form).toContain("Enviando…");
    // Cada salida por error tiene que soltar el botón, o queda muerto.
    const sueltas = form.match(/ocupado\(false\)/g) ?? [];
    expect(sueltas.length).toBeGreaterThanOrEqual(3);
  });
});
