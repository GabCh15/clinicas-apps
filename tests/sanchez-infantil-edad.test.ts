import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildLeadPayload, leadErrorMessage, shouldFireLead } from "../src/lib/lead";
import { validateLead } from "../functions/api/_lib/validate";
import {
  SANCHEZ_IMPLANTES_HEADER,
  SANCHEZ_SHEET_HEADER,
  leadRowToSanchezValues,
} from "../functions/api/adapters/sanchez-arranz";
import {
  isLeadPath,
  shouldFireLead as shouldFireLeadTransitions,
} from "../src/lib/pixel-transitions";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

const base = {
  clinic: "sanchez-arranz",
  nombre: "Lucía Gil",
  telefono: "612345678",
  email: "lucia@example.com",
  hijo: "Hugo, 6 años",
  consent: true as const,
  query: "",
  cookieHeader: "",
};

describe("sanchez-infantil-edad: payload con edad", () => {
  it("propaga el tramo de edad y lo omite cuando está ausente (implantes intacto)", () => {
    expect(buildLeadPayload({ ...base, edad: "6-o-menos" }).edad).toBe("6-o-menos");
    expect(buildLeadPayload({ ...base, edad: "7-o-mas" }).edad).toBe("7-o-mas");
    expect(buildLeadPayload({ ...base }).edad).toBeUndefined();
  });

  it("mapea invalid_edad a un mensaje amistoso", () => {
    expect(leadErrorMessage("invalid_edad")).toMatch(/edad/i);
  });
});

describe("sanchez-infantil-edad: validación backend", () => {
  it("acepta lead infantil con edad válida y consent true (implícito del hidden)", () => {
    for (const edad of ["6-o-menos", "7-o-mas"]) {
      const r = validateLead({
        clinic: "sanchez-arranz",
        nombre: "Lucía Gil",
        telefono: "612345678",
        email: "lucia@example.com",
        hijo: "Hugo, 6 años",
        edad,
        consent: true,
        utms: {},
      });
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.row.edad).toBe(edad);
    }
  });

  it("rechaza tramo de edad fuera del enum (invalid_edad)", () => {
    const r = validateLead({
      clinic: "sanchez-arranz",
      nombre: "Lucía Gil",
      telefono: "612345678",
      email: "lucia@example.com",
      edad: "7",
      consent: true,
      utms: {},
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe("invalid_edad");
  });

  it("NO relaja el consent: sin consent true se rechaza aunque haya edad", () => {
    for (const consent of [false, undefined]) {
      const r = validateLead({
        clinic: "sanchez-arranz",
        nombre: "Lucía Gil",
        telefono: "612345678",
        email: "lucia@example.com",
        edad: "7-o-mas",
        consent: consent as unknown as true,
        utms: {},
      });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toBe("invalid_consent");
    }
  });

  it("formularios sin edad intactos: goi exige consent y sanchez sin edad acepta como antes", () => {
    expect(
      validateLead({
        clinic: "goi",
        nombre: "María López",
        telefono: "612345678",
        email: "maria@example.com",
        horario: "tarde",
        consent: false as unknown as true,
        utms: {},
      }).ok,
    ).toBe(false);
    const sanchezSinEdad = validateLead({
      clinic: "sanchez-arranz",
      nombre: "Lucía Gil",
      telefono: "612345678",
      email: "lucia@example.com",
      consent: true,
      utms: {},
    });
    expect(sanchezSinEdad.ok).toBe(true);
    if (sanchezSinEdad.ok) expect(sanchezSinEdad.row.edad).toBeUndefined();
  });
});

describe("sanchez-infantil-edad: columna EDAD en el sheet", () => {
  it("LEADS_JORNADA suma EDAD al final sin tocar el orden previo", () => {
    expect(SANCHEZ_SHEET_HEADER).toEqual(["FECHA", "NOMBRE", "MÓVIL", "EMAIL", "HIJO", "EDAD"]);
  });

  it("7-o-mas no se persiste en EDAD (solo routing); 6-o-menos va al tab temprano, no a jornada", () => {
    const values = leadRowToSanchezValues(
      {
        nombre: "Lucía Gil",
        telefono: "+34612345678",
        email: "lucia@example.com",
        hijo: "Hugo, 6 años",
        edad: "7-o-mas",
        consent: true,
        clinic: "sanchez-arranz",
        utms: {},
      },
      "2026-01-01T00:00:00.000Z",
    );
    expect(values).toHaveLength(SANCHEZ_SHEET_HEADER.length);
    expect(values[5]).toBe("");
  });

  it("header de implantes intacto (sin EDAD)", () => {
    expect(SANCHEZ_IMPLANTES_HEADER).not.toContain("EDAD");
  });
});

describe("sanchez-infantil-edad: form con flag fields.edad", () => {
  it("radio edad requerido con los dos tramos y estilo radioCls", () => {
    const form = read("src/components/FormLeadSanchez.astro");
    expect(form).toContain("fields?.edad");
    expect(form).toMatch(/name="edad"/);
    expect(form).toContain('value="6-o-menos"');
    expect(form).toContain('value="7-o-mas"');
    expect(form).toMatch(/6 o menos/);
    expect(form).toMatch(/7 o m.s/);
    expect(form).toMatch(/required/);
  });

  it("solo la variante edad quita el checkbox y muestra el aviso con link", () => {
    const form = read("src/components/FormLeadSanchez.astro");
    expect(form).toMatch(/Enviando este formulario aceptas nuestra.*pol.tica de privacidad.*llamarte para agendar una valoraci.n infantil/s);
    expect(form).toMatch(/name="consent" type="hidden" value="on"/);
    // La rama sin flag mantiene el checkbox obligatorio intacto
    expect(form).toMatch(/name="consent" type="checkbox" required/);
  });

  it("frontend valida el tramo, envía consent implícito y usa body.redirect (?id=) con 6-o-menos", () => {
    const form = read("src/components/FormLeadSanchez.astro");
    expect(form).toContain("invalid_edad");
    // Rama peques: redirect del backend tal cual (lleva ?id= con el
    // ID estable de la fila); nada hardcodeado a rutas de peques.
    expect(form).toMatch(/hasEdad && edad === "6-o-menos"[\s\S]*?body\.redirect/);
    expect(form).not.toContain('"/gracias-vuelta-peques');
    expect(form).not.toContain('"/gracias-peques"');
    expect(form).toMatch(/hasEdad/);
  });

  it("vuelta-cole activa el radio de edad vía showEdadRadio (jornada-infantil borrada)", () => {
    expect(existsSync(join(root, "src/pages/jornada-infantil.astro"))).toBe(false);
    const vc = read("src/pages/vuelta-cole.astro");
    expect(vc).toMatch(/showEdadRadio/);
  });
});

describe("sanchez-infantil-edad: /gracias-vuelta-peques sin conversión (port de gracias-peques)", () => {
  it("existe la página única de peques con copy cálido + botón WhatsApp general", () => {
    // La ruta GOI /gracias-peques existe de nuevo, pero Sánchez conserva su
    // flujo aislado en /gracias-vuelta-peques.
    expect(existsSync(join(root, "src/pages/gracias-peques.astro"))).toBe(true);
    expect(existsSync(join(root, "src/pages/gracias-vuelta-peques.astro"))).toBe(true);
    const src = read("src/pages/gracias-vuelta-peques.astro");
    expect(src).toContain('data-testid="gracias-vuelta-peques-card"');
    expect(src).toMatch(/Cl.nica Dental S.nchez Arranz/);
    expect(src).toMatch(/Ups, a.n no es el momento/);
    expect(src).toMatch(/Esta campa.a es para ni.os mayores de 7 a.os/);
    expect(src).toMatch(/todav.a no sea el momento/);
    expect(src).toMatch(/Solo una excepci.n/);
    expect(src).toMatch(/caries, una mancha, un golpe/);
    expect(src).toMatch(/o si t. tienes algo pendiente/);
    expect(src).toContain("wa.me/34683265008");
    expect(src).toMatch(/947 200 375/);
  });

  it("mini-form cumple: date + POST a /api/peque-cumple con ?id= (legacy sin ?id=), sin conversión", () => {
    const src = read("src/pages/gracias-vuelta-peques.astro");
    expect(src).toMatch(/Fecha de nacimiento de tu hijo/);
    expect(src).toMatch(/type="date"/);
    expect(src).toContain('name="fecha_nacimiento"');
    expect(src).toMatch(/AV.SAME CUANDO CUMPLA A.OS/i);
    expect(src).toContain("peque_cumple");
    expect(src).toContain("localStorage");
    expect(src).toMatch(/¡Anotado! Te llamaremos cuando cumpla a.os/);
    // La fecha actualiza la columna H de la fila (?id=): POST real al
    // endpoint de cumple; nada a /api/lead ni píxel ni conversión.
    expect(src).toContain("/api/peque-cumple");
    expect(src).toMatch(/fetch\s*\(\s*"\/api\/peque-cumple"/);
    expect(src).not.toMatch(/<PixelManager/);
    expect(src).not.toContain("/api/lead");
    expect(src).not.toMatch(/\?lead_ok/);
  });

  it("ni shouldFireLead ni PixelManager incluyen peques (Meta no aprende estos leads)", () => {
    expect(shouldFireLead({ path: "/gracias-vuelta-peques", leadOk: true, alreadyFired: false })).toBe(false);
    expect(shouldFireLeadTransitions({ pathname: "/gracias-vuelta-peques", leadOk: true, fired: false })).toBe(false);
    expect(isLeadPath("/gracias-vuelta-peques")).toBe(false);
    const pm = read("src/components/PixelManager.astro");
    // Solo el comentario histórico nombra la ruta; isLeadPath no la lista.
    expect(pm).not.toMatch(/clean === "\/gracias-vuelta-peques"/);
    // Resto de rutas de conversión intactas (consolidada en /gracias)
    expect(shouldFireLead({ path: "/gracias", leadOk: true, alreadyFired: false })).toBe(true);
  });
});
