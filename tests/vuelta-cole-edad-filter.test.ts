import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { validateLead } from "../functions/api/_lib/validate";
import { handleLeadRequest } from "../functions/api/lead";
import {
  SANCHEZ_SHEET_HEADER,
  SANCHEZ_VUELTA_COLE_HEADER,
  leadRowToVueltaColeValues,
} from "../functions/api/adapters/sanchez-arranz";
import { isSlugAllowed } from "../src/config/clinic";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

const baseVueltaCole = {
  clinic: "sanchez-arranz",
  nombre: "Lucía Gil",
  telefono: "612345678",
  email: "lucia@example.com",
  hijo: "Hugo, 8 años",
  slug: "vuelta-cole",
  consent: true as const,
  utms: {},
};

describe("vuelta-cole-edad-filter: backend exige edad solo en vuelta-cole", () => {
  it("rechaza sin edad o con tramo inválido (invalid_edad)", () => {
    const { edad: _omit, ...sinEdad } = { ...baseVueltaCole, edad: "7-o-mas" as const };
    void _omit;
    const missing = validateLead({ ...sinEdad });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error).toBe("invalid_edad");

    const blank = validateLead({ ...baseVueltaCole, edad: "   " });
    expect(blank.ok).toBe(false);
    if (!blank.ok) expect(blank.error).toBe("invalid_edad");

    const bad = validateLead({ ...baseVueltaCole, edad: "7" });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toBe("invalid_edad");
  });

  it("acepta ambos tramos (7 exactos van al flujo normal)", () => {
    for (const edad of ["6-o-menos", "7-o-mas"]) {
      const r = validateLead({ ...baseVueltaCole, edad });
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.row.edad).toBe(edad);
    }
  });

  it("no regresión: sanchez sin slug vuelta-cole y goi siguen sin exigir edad", () => {
    const sanchezJornada = validateLead({
      clinic: "sanchez-arranz",
      nombre: "Lucía Gil",
      telefono: "612345678",
      email: "lucia@example.com",
      consent: true,
      utms: {},
    });
    expect(sanchezJornada.ok).toBe(true);

    const goi = validateLead({
      clinic: "goi",
      nombre: "María López",
      telefono: "612345678",
      email: "maria@example.com",
      horario: "tarde",
      consent: true,
      utms: {},
    });
    expect(goi.ok).toBe(true);
  });
});

describe("vuelta-cole-edad-filter: redirect por edad", () => {
  const adapter = () => ({ persistLead: vi.fn().mockResolvedValue(undefined) });

  it("6-o-menos con slug vuelta-cole → /gracias-vuelta-peques (el adapter real persiste en el tab temprano)", async () => {
    const a = adapter();
    const res = await handleLeadRequest({ ...baseVueltaCole, edad: "6-o-menos" }, {}, a);
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, redirect: "/gracias-vuelta-peques" });
    expect(a.persistLead).toHaveBeenCalledTimes(1);
  });

  it("6-o-menos con otro slug (jornada) → /gracias-vuelta-peques (el adapter real persiste en el tab temprano)", async () => {
    const a = adapter();
    const jornada = await handleLeadRequest(
      {
        clinic: "sanchez-arranz",
        nombre: "Lucía Gil",
        telefono: "612345678",
        email: "lucia@example.com",
        hijo: "Hugo, 5 años",
        slug: "jornada-infantil",
        edad: "6-o-menos",
        consent: true,
        utms: {},
      },
      {},
      a,
    );
    expect(jornada.status).toBe(200);
    expect(jornada.json).toEqual({ ok: true, redirect: "/gracias-vuelta-peques" });
    expect(a.persistLead).toHaveBeenCalledTimes(1);
  });

  it("7-o-mas → /gracias (flujo normal)", async () => {
    const res = await handleLeadRequest({ ...baseVueltaCole, edad: "7-o-mas" }, {}, adapter());
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, redirect: "/gracias?lead_ok=1" });
  });

  it("sanchez sin edad (otro slug) → /gracias; dentalara y default intactos", async () => {
    const sanchez = await handleLeadRequest(
      {
        clinic: "sanchez-arranz",
        nombre: "Ana",
        telefono: "612345678",
        email: "ana@example.com",
        consent: true,
        utms: {},
      },
      {},
      adapter(),
    );
    expect(sanchez.json).toEqual({ ok: true, redirect: "/gracias?lead_ok=1" });

    const dentalara = await handleLeadRequest(
      {
        clinic: "dentalara",
        nombre: "Ana",
        telefono: "612345678",
        email: "ana@example.com",
        consent: true,
        utms: {},
      },
      {},
      adapter(),
    );
    // Paso 1 intacto: devuelve lead_id (el redirect a /gracias-reclutamiento
    // solo ocurre en el paso 2).
    expect(dentalara.status).toBe(200);
    expect(dentalara.json.ok).toBe(true);
    expect(dentalara.json).toHaveProperty("lead_id");

    const goi = await handleLeadRequest(
      {
        clinic: "goi",
        nombre: "Ana",
        telefono: "612345678",
        email: "ana@example.com",
        horario: "tarde",
        consent: true,
        utms: {},
      },
      {},
      adapter(),
    );
    expect(goi.json).toEqual({ ok: true, redirect: "/gracias?lead_ok=1" });
  });

  it("vuelta-cole sin edad → 400 invalid_edad (no redirect)", async () => {
    const a = adapter();
    const res = await handleLeadRequest({ ...baseVueltaCole }, {}, a);
    expect(res.status).toBe(400);
    expect(res.json).toEqual({ ok: false, error: "invalid_edad" });
    expect(a.persistLead).not.toHaveBeenCalled();
  });

  it("spam con 6-o-menos y slug vuelta-cole redirige a /gracias-vuelta-peques sin persistir", async () => {
    const a = adapter();
    const res = await handleLeadRequest(
      { ...baseVueltaCole, edad: "6-o-menos", hp: "bot" },
      {},
      a,
    );
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, redirect: "/gracias-vuelta-peques" });
    expect(a.persistLead).not.toHaveBeenCalled();
  });

  it("spam con 6-o-menos y otro slug redirige a /gracias-vuelta-peques sin persistir", async () => {
    const a = adapter();
    const res = await handleLeadRequest(
      { ...baseVueltaCole, slug: "jornada-infantil", edad: "6-o-menos", hp: "bot" },
      {},
      a,
    );
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, redirect: "/gracias-vuelta-peques" });
    expect(a.persistLead).not.toHaveBeenCalled();
  });
});

describe("vuelta-cole-edad-filter: slug permitido solo en sanchez", () => {
  it("vuelta-cole solo existe bajo CLINIC=sanchez-arranz", () => {
    expect(isSlugAllowed("sanchez-arranz", "vuelta-cole")).toBe(true);
    expect(isSlugAllowed("goi", "vuelta-cole")).toBe(false);
    expect(isSlugAllowed("dentalara", "vuelta-cole")).toBe(false);
  });
});

describe("vuelta-cole-edad-filter: layout real LEADS_VUELTA AL COLE (5 cols)", () => {
  it("vuelta-cole calca el Sheet real; LEADS_JORNADA intacta con EDAD al final", () => {
    expect(SANCHEZ_VUELTA_COLE_HEADER).toEqual(["FECHA ENTRADA", "años", "NOMBRE", "MÓVIL", "EMAIL"]);
    expect(SANCHEZ_SHEET_HEADER).toEqual(["FECHA", "NOMBRE", "MÓVIL", "EMAIL", "HIJO", "EDAD"]);
  });

  it("la fila validada de vuelta-cole usa el orden exacto con años siempre vacío", () => {
    const r = validateLead({ ...baseVueltaCole, edad: "7-o-mas" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const values = leadRowToVueltaColeValues(r.row, "2026-09-28T00:00:00.000Z");
    expect(values).toHaveLength(SANCHEZ_VUELTA_COLE_HEADER.length);
    expect(values).toEqual([
      "2026-09-28T00:00:00.000Z",
      "",
      "Lucía Gil",
      "612345678",
      "lucia@example.com",
    ]);
    expect(values[1]).toBe("");
  });
});

describe("vuelta-cole-edad-filter: form con props opt-in", () => {
  it("expone showEdadRadio (default false) y consentMode (default checkbox)", () => {
    const form = read("src/components/FormLeadSanchez.astro");
    expect(form).toContain("showEdadRadio");
    expect(form).toContain("showEdadRadio = false");
    expect(form).toContain('consentMode = "checkbox"');
    expect(form).toMatch(/name="edad"/);
    expect(form).toContain('value="6-o-menos"');
    expect(form).toContain('value="7-o-mas"');
    expect(form).toContain("Edad de tu hijo");
  });

  it("modo notice muestra el aviso con link y envía consent implícito", () => {
    const form = read("src/components/FormLeadSanchez.astro");
    expect(form).toContain('consentMode="notice"');
    // /privacidad es la política de Dentalara: el resto de clínicas conserva su URL externa.
    expect(form).toContain('href={privacyHref}');
    expect(form).toContain('"/privacidad"');
    expect(form).not.toContain("sanchezarranz.com/politica-de-privacidad");
    expect(form).toMatch(/Enviando este formulario aceptas nuestra.*valoraci.n infantil/s);
    expect(form).toMatch(/name="consent" type="hidden" value="on"/);
    // Rama checkbox intacta para el resto de instancias
    expect(form).toMatch(/name="consent" type="checkbox" required/);
  });

  it("vuelta-cole activa AMBAS props en f68/f12/f13 y nadie más usa showEdadRadio", () => {
    const vc = read("src/pages/vuelta-cole.astro");
    for (const id of ["f68", "f12", "f13"]) {
      expect(vc).toMatch(new RegExp(`instanceId="${id}"[\\s\\S]*?showEdadRadio`));
      expect(vc).toMatch(new RegExp(`instanceId="${id}"[\\s\\S]*?consentMode="notice"`));
      expect(vc).toMatch(new RegExp(`instanceId="${id}"[\\s\\S]*?hijo: false`));
    }
    expect(read("src/pages/implantes.astro")).not.toContain("showEdadRadio");
  });
});

describe("vuelta-cole-edad-filter: /gracias-vuelta-peques única de peques (con mini-form, sin conversión)", () => {
  it("página con prerender=false, LandingLayout, bleed, WhatsApp general y NAP Burgos", () => {
    const src = read("src/pages/gracias-vuelta-peques.astro");
    expect(src).toContain("prerender = false");
    expect(src).toContain("LandingLayout");
    expect(src).toContain("bleed");
    expect(src).toContain('data-testid="gracias-vuelta-peques-card"');
    // Consolidación 2026-09-29: WA de consulta dental general (port de peques).
    expect(src).toContain("wa.me/34683265008");
    expect(src).toContain("tengo%20una%20consulta%20dental");
    expect(src).toMatch(/WhatsApp/);
    expect(src).toMatch(/Ups, a.n no es el momento/);
    expect(src).toMatch(/ni.os mayores de 7 a.os/);
    expect(src).toMatch(/Solo una excepci.n/);
    expect(src).toContain("Clínica Dental Sánchez Arranz · C/ Progreso, 10 – Burgos 09002");
    expect(src).toMatch(/947 200 375/);
    expect(src).toMatch(/<form/i);
  });

  it("/gracias-vuelta-peques porta el contenido de la antigua gracias-peques (jornada borrada)", () => {
    const src = read("src/pages/gracias-vuelta-peques.astro");
    expect(src).toContain('data-testid="gracias-vuelta-peques-card"');
    expect(src).toMatch(/Ups, a.n no es el momento/);
    expect(src).toMatch(/Fecha de nacimiento de tu hijo/);
    expect(src).toMatch(/Solo una excepci.n/);
    expect(src).toMatch(/947 200 375/);
  });
});

describe("vuelta-cole relaxed: solo teléfono + edad obligatorios", () => {
  const minimoVueltaCole = {
    clinic: "sanchez-arranz",
    telefono: "612345678",
    slug: "vuelta-cole",
    edad: "7-o-mas" as const,
    consent: true as const,
    utms: {},
  };

  it("submit sin nombre/email/hijo → ok", () => {
    const r = validateLead({ ...minimoVueltaCole, nombre: "", email: "" });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.row.telefono).toBe("612345678");
      expect(r.row.edad).toBe("7-o-mas");
      expect(r.row).not.toHaveProperty("email");
    }
  });

  it("nombre de 1 letra → invalid_nombre aun en vuelta-cole", () => {
    const r = validateLead({ ...minimoVueltaCole, nombre: "A", email: "" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe("invalid_nombre");
  });

  it("email vacío → ok; email no vacío inválido → invalid_email", () => {
    const okVacio = validateLead({ ...minimoVueltaCole, nombre: "", email: "" });
    expect(okVacio.ok).toBe(true);
    const bad = validateLead({ ...minimoVueltaCole, nombre: "", email: "no-es-email" });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toBe("invalid_email");
  });

  it("sin teléfono → invalid_telefono", () => {
    const r = validateLead({ ...minimoVueltaCole, nombre: "", email: "", telefono: "" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe("invalid_telefono");
  });

  it("sin edad → invalid_edad aunque vengan teléfono y resto", () => {
    const { edad: _omit, ...sinEdad } = minimoVueltaCole;
    void _omit;
    const r = validateLead({ ...sinEdad, nombre: "", email: "" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe("invalid_edad");
  });

  it("no regresión: sin nombre en otro slug sigue fallando; email vacío ahora es ok", () => {
    const sinNombre = validateLead({
      clinic: "sanchez-arranz",
      nombre: "",
      telefono: "612345678",
      email: "lucia@example.com",
      consent: true,
      utms: {},
    });
    expect(sinNombre.ok).toBe(false);
    if (!sinNombre.ok) expect(sinNombre.error).toBe("invalid_nombre");

    const sinEmail = validateLead({
      clinic: "sanchez-arranz",
      nombre: "Lucía Gil",
      telefono: "612345678",
      email: "",
      consent: true,
      utms: {},
    });
    expect(sinEmail.ok).toBe(true);
    if (sinEmail.ok) expect(sinEmail.row.email).toBeUndefined();
  });

  it("form: relaxedRequired default false, vuelta-cole f68/f12/f13 lo activan, teléfono y form con autocomplete off", () => {
    const form = read("src/components/FormLeadSanchez.astro");
    expect(form).toContain("relaxedRequired");
    expect(form).toContain("relaxedRequired = false");
    expect(form).toContain("required={!relaxedRequired}");
    expect(form).toMatch(/autocomplete=\{relaxedRequired \? "off" : "tel"\}/);
    expect(form).toMatch(/autocomplete=\{relaxedRequired \? "off" : undefined\}/);
    expect(form).toContain('data-relaxed');
    // Teléfono + radio edad conservan required; email/nombre lo relajan
    expect(form).toMatch(/name="telefono"[\s\S]*?required/);
    expect(form).toMatch(/name="edad"[\s\S]*?required/);
    // Rama relaxed del script: email vacío OK, no vacío se valida
    expect(form).toContain('form.dataset.relaxed === "1"');
    const vc = read("src/pages/vuelta-cole.astro");
    for (const id of ["f68", "f12", "f13"]) {
      expect(vc).toMatch(new RegExp(`instanceId="${id}"[\\s\\S]*?relaxedRequired`));
    }
  });
});

describe("vuelta-cole-edad-filter: /gracias-vuelta-peques con mini-form cumple (POST + legacy sin conversión)", () => {
  it("página con prerender=false, LandingLayout, bleed, WhatsApp y NAP", () => {
    const src = read("src/pages/gracias-vuelta-peques.astro");
    expect(src).toContain("prerender = false");
    expect(src).toContain("LandingLayout");
    expect(src).toContain("bleed");
    expect(src).toContain('data-testid="gracias-vuelta-peques-card"');
    expect(src).toMatch(/34683265008/);
    expect(src).toMatch(/WhatsApp/);
    expect(src).toMatch(/S.nchez Arranz/);
    expect(src).toMatch(/Ups, a.n no es el momento/);
    // Mini-form: date + POST a /api/peque-cumple con ?id=, localStorage +
    // éxito solo si ok (o sin ?id=, modo legacy). Sin conversión.
    expect(src).toMatch(/<form/i);
    expect(src).toMatch(/type="date"/);
    expect(src).toContain("peque_cumple");
    expect(src).toContain("localStorage");
    expect(src).toContain("/api/peque-cumple");
    expect(src).toContain("fecha_nacimiento");
    expect(src).not.toContain("/api/lead");
    expect(src).not.toMatch(/\?lead_ok/);
    expect(src).not.toMatch(/<PixelManager/);
  });
});
