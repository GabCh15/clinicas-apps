import { describe, expect, it } from "vitest";
import { SANCHEZ_ONLY_SLUGS } from "../src/config/clinic";
import {
  LANDINGS,
  formPropsFor,
  ingestaColumnsFor,
  isDeclaredLanding,
  landingFor,
  landingsForClinic,
  queueHeaderFor,
} from "../src/landings/registry";
import { CLINIC_SHEETS, SHEET_LANDING_FIELDS, requiredIngestaHeader } from "../functions/api/_lib/sheetContract";

/**
 * The declaration is the source of truth: these tests pin that what it derives is
 * exactly what the live pages hardcode today (vuelta-cole and estética), so the
 * page can be switched to the declaration without changing behaviour.
 */
describe("landings · declaración de vuelta-cole (caso de referencia)", () => {
  const landing = landingFor("vuelta-cole")!;

  it("está declarada para sánchez, categoría infantil, en la cola de vuelta al cole", () => {
    expect(landing).toBeDefined();
    expect(landing.clinic).toBe("sanchez-arranz");
    expect(landing.category).toBe("infantil");
    expect(landing.queue).toBe("LEADS_VUELTA AL COLE");
    expect(landing.identity).toEqual({ nino: true });
  });

  it("deriva el prefijo de su cola: núcleo + el niño, sin motivo", () => {
    expect(queueHeaderFor(landing)).toEqual([
      "FECHA ENTRADA",
      "NOMBRE Y EDAD DEL NIÑO",
      "NOMBRE",
      "MÓVIL",
      "EMAIL",
    ]);
  });

  it("no pide columnas de ingesta: el formulario no recoge el nombre del niño (solo el tramo de edad)", () => {
    expect(ingestaColumnsFor(landing)).toEqual([]);
    // La columna del niño sí está en el prefijo de su COLA: la reserva la app y la
    // rellena la clínica al llamar.
    expect(queueHeaderFor(landing)).toContain(SHEET_LANDING_FIELDS.nino);
    expect(requiredIngestaHeader(ingestaColumnsFor(landing))).not.toContain(SHEET_LANDING_FIELDS.nino);
  });

  it("deriva exactamente los props que hoy están hardcodeados en la página", () => {
    const props = formPropsFor(landing);
    expect(props.slug).toBe("vuelta-cole");
    expect(props.submitLabel).toBe("QUIERO QUE ME LLAMÉIS");
    expect(props.consentMode).toBe("notice");
    expect(props.consentText).toContain("valoración infantil");
    expect(props.showEdadRadio).toBe(true);
    expect(props.relaxedRequired).toBe(true);
    expect(props.emailOptional).toBe(false);
    expect(props.fields).toEqual({ hijo: false, consulta: false, situacion: false, documento: false, horario: false });
  });

  it("monta los tres formularios de la página (topbar, hero y cierre)", () => {
    expect(landing.instances.map((i) => i.id)).toEqual(["f68", "f12", "f13"]);
    expect(landing.instances[0].variant).toBe("superior");
  });

  it("declara su evento y su gracias", () => {
    expect(landing.event).toEqual({ name: "user_lead", kind: "custom" });
    expect(landing.thankYou).toBe("/gracias?lead_ok=1");
  });
});

describe("landings · declaración de estética", () => {
  const landing = landingFor("estetica")!;

  it("está declarada para sánchez, categoría estética, en su propia cola", () => {
    expect(landing.clinic).toBe("sanchez-arranz");
    expect(landing.category).toBe("estetica");
    expect(landing.queue).toBe("LEADS_ESTETICA");
    expect(landing.identity).toEqual({ motivo: true });
  });

  it("deriva el prefijo de su cola sin el niño (la landing no lo pide)", () => {
    expect(queueHeaderFor(landing)).toEqual([
      "FECHA ENTRADA",
      "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
      "NOMBRE",
      "MÓVIL",
      "EMAIL",
    ]);
  });

  it("deriva email opcional y consulta, y sus columnas de ingesta", () => {
    const props = formPropsFor(landing);
    expect(props.emailOptional).toBe(true);
    expect(props.relaxedRequired).toBe(false);
    expect(props.showEdadRadio).toBe(false);
    expect(props.fields.consulta).toBe(true);
    expect(props.placeholders?.nombre ?? landing.placeholders?.nombre).toBe("Dinos tu nombre y apellido");
    expect(props.consultaRows).toBe(2);
    expect(ingestaColumnsFor(landing)).toEqual([SHEET_LANDING_FIELDS.motivo]);
  });

  it("monta los cinco formularios de la página", () => {
    expect(landing.instances).toHaveLength(5);
    expect(landing.instances[0].id).toBe("estetica-hero");
    expect(landing.instances.every((i) => i.variant === "medio")).toBe(true);
  });
});

describe("landings · registro y consistencia con el resto del sistema", () => {
  it("la ruta de una landing declarada solo existe en su clínica", () => {
    expect(isDeclaredLanding("sanchez-arranz", "estetica")).toBe(true);
    expect(isDeclaredLanding("sanchez-arranz", "vuelta-cole")).toBe(true);
    expect(isDeclaredLanding("goi", "estetica")).toBe(false);
    expect(isDeclaredLanding("sanchez-arranz", "no-existe")).toBe(false);
    expect(isDeclaredLanding("sanchez-arranz", undefined)).toBe(false);
  });

  it("cada landing declara una cola que existe en el registro de su clínica", () => {
    for (const landing of LANDINGS) {
      const clinic = CLINIC_SHEETS.find((entry) => entry.clinic === landing.clinic);
      expect(clinic, `${landing.slug}: clínica ${landing.clinic}`).toBeDefined();
      const queue = clinic!.queues.find((q) => q.tab === landing.queue);
      expect(queue, `${landing.slug}: cola ${landing.queue}`).toBeDefined();
      expect(queue!.identity, `${landing.slug}: identidad de la cola`).toEqual(landing.identity);
    }
  });

  it("ninguna landing declara una cola con identidad distinta a la declarada por la landing", () => {
    for (const landing of LANDINGS) {
      const clinic = CLINIC_SHEETS.find((entry) => entry.clinic === landing.clinic)!;
      const queue = clinic.queues.find((q) => q.tab === landing.queue)!;
      expect(queue.identity).toEqual(landing.identity);
    }
  });

  it("toda landing declarada pertenece a la allowlist de slugs (no se inventan rutas)", () => {
    const allowlist = new Set<string>(SANCHEZ_ONLY_SLUGS);
    for (const landing of LANDINGS) {
      if (landing.clinic === "sanchez-arranz") {
        expect(allowlist.has(landing.slug), `${landing.slug} no está en SANCHEZ_ONLY_SLUGS`).toBe(true);
      }
    }
  });

  it("los slugs del lote de sánchez que aún no están declarados quedan explícitos", () => {
    const declarados = new Set(landingsForClinic("sanchez-arranz").map((l) => l.slug));
    const pendientes = SANCHEZ_ONLY_SLUGS.filter((slug) => !declarados.has(slug));
    expect(pendientes).toEqual(["lp-a1-no-esperes-a-que-empeore", "lp-a2-vuelve-a-sonreir", "lp-a3-solucion-rapida", "lp-a4-especialista-que-acompana"]);
  });
});
