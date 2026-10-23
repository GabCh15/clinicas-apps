import { describe, expect, it } from "vitest";
import {
  DENTALARA_ONLY_SLUGS,
  getClinicConfig,
  isAllowedClinic,
  isSlugAllowed,
} from "../src/config/clinic";
import {
  DENTALARA_COMERCIAL_HEADER,
  DENTALARA_TCAE_HEADER,
  leadRowToDentalaraValues,
  resolveDentalaraTab,
  DENTALARA_TAB_COMERCIAL,
  DENTALARA_TAB_TCAE,
} from "../functions/api/adapters/dentalara";
import { validateLead } from "../functions/api/_lib/validate";
import { shouldFireLead } from "../src/lib/lead";

const paso1 = (over: Record<string, unknown> = {}) => ({
  clinic: "dentalara",
  slug: "reclutamiento-comercial",
  step: 1,
  nombre: "Ana Pérez",
  telefono: "612345678",
  email: "ana@example.com",
  consent: true,
  ...over,
});

describe("dentalara clinic config", () => {
  it("permite dentalara con su pixel id provisional", () => {
    expect(isAllowedClinic("dentalara")).toBe(true);
    expect(getClinicConfig("dentalara").pixelId).toBe("2534401920409037");
  });

  it("expone los 3 slugs exclusivos", () => {
    expect([...DENTALARA_ONLY_SLUGS]).toEqual([
      "reclutamiento-comercial",
      "reclutamiento-tcae",
      "gracias-reclutamiento",
    ]);
  });

  it("responde 404 para slug dentalara fuera de allowlist", () => {
    expect(isSlugAllowed("dentalara", "reclutamiento-comercial")).toBe(true);
    // `implantes` pasa a ser ruta de dentalara (landing de implantes): la
    // landing de estética y el resto de slugs siguen cerrados.
    expect(isSlugAllowed("dentalara", "implantes")).toBe(true);
    expect(isSlugAllowed("dentalara", "estetica")).toBe(false);
    expect(isSlugAllowed("dentalara", "slug-inventado")).toBe(false);
    expect(isSlugAllowed("goi", "reclutamiento-comercial")).toBe(false);
  });
});

describe("resolveDentalaraTab", () => {
  it("mapea comercial a LEADS_RRHH_COMERCIAL", () => {
    expect(resolveDentalaraTab({ slug: "reclutamiento-comercial" })).toBe(
      DENTALARA_TAB_COMERCIAL,
    );
  });

  it("mapea tcae a LEADS_RRHH_TCAE", () => {
    expect(resolveDentalaraTab({ slug: "reclutamiento-tcae" })).toBe(DENTALARA_TAB_TCAE);
  });
});

describe("dentalara headers", () => {
  it("tab comercial empieza por ID,FECHA ENTRADA,NOMBRE,MÓVIL,EMAIL", () => {
    expect(DENTALARA_COMERCIAL_HEADER.slice(0, 5)).toEqual([
      "ID",
      "FECHA ENTRADA",
      "NOMBRE",
      "MÓVIL",
      "EMAIL",
    ]);
  });

  it("tab tcae incluye TITULACION y MOTIVACION", () => {
    expect(DENTALARA_TCAE_HEADER.slice(0, 5)).toEqual([
      "ID",
      "FECHA ENTRADA",
      "NOMBRE",
      "MÓVIL",
      "EMAIL",
    ]);
    expect(DENTALARA_TCAE_HEADER).toContain("TITULACION");
    expect(DENTALARA_TCAE_HEADER).toContain("MOTIVACION");
  });

  it("serializa fila comercial en orden de columnas", () => {
    const values = leadRowToDentalaraValues(
      {
        nombre: "Ana",
        telefono: "+34612345678",
        email: "a@x.com",
        consent: true,
        clinic: "dentalara",
        utms: {},
        slug: "reclutamiento-comercial",
        lead_id: "L1",
        autonomo: "Sí",
      },
      DENTALARA_COMERCIAL_HEADER,
      "2026-01-01T00:00:00.000Z",
    );
    expect(values.slice(0, 6)).toEqual([
      "L1",
      "2026-01-01T00:00:00.000Z",
      "Ana",
      "+34612345678",
      "a@x.com",
      "Sí",
    ]);
  });
});

describe("validate paso 1 dentalara", () => {
  it("acepta paso 1 válido sin horario", () => {
    const v = validateLead(paso1());
    expect(v.ok).toBe(true);
  });

  it("rechaza email inválido y teléfono demasiado corto", () => {
    expect(validateLead(paso1({ email: "mal" }))).toEqual({
      ok: false,
      error: "invalid_email",
    });
    expect(validateLead(paso1({ telefono: "123" }))).toEqual({
      ok: false,
      error: "invalid_telefono",
    });
  });

  it("rechaza sin consent", () => {
    expect(validateLead(paso1({ consent: false }))).toEqual({
      ok: false,
      error: "invalid_consent",
    });
  });
});

describe("validate paso 2 dentalara", () => {
  const paso2Comercial = (over: Record<string, unknown> = {}) =>
    paso1({
      step: 2,
      lead_id: "L1",
      autonomo: "Sí, estoy de alta",
      exp_venta: "1 a 3 años",
      cierre_3k: "Alguna vez",
      exp_dental: "Sí",
      exp_cierres: "No",
      ...over,
    });

  it("acepta paso 2 comercial completo", () => {
    expect(validateLead(paso2Comercial()).ok).toBe(true);
  });

  it("rechaza paso 2 sin lead_id", () => {
    const { lead_id: _drop, ...sinId } = paso2Comercial();
    void _drop;
    expect(validateLead(sinId)).toEqual({ ok: false, error: "missing_lead_id" });
  });

  it("rechaza select obligatorio vacío en comercial", () => {
    expect(validateLead(paso2Comercial({ autonomo: "" }))).toEqual({
      ok: false,
      error: "invalid_autonomo",
    });
  });

  it("rechaza motivacion mayor a 2000 caracteres", () => {
    expect(validateLead(paso2Comercial({ motivacion: "x".repeat(2001) }))).toEqual({
      ok: false,
      error: "invalid_motivacion",
    });
  });

  it("exige titulacion en tcae y no en comercial", () => {
    const tcaeBase = {
      slug: "reclutamiento-tcae",
      titulacion: "Sí",
      experiencia: "1 a 3 años",
      manejo_gesden: "Sí",
      manejo_radio: "No",
      manejo_esterilizacion: "Sí",
      manejo_cirugia: "No",
      manejo_orto: "Sí",
      apoyo_recepcion: "Sí",
    };
    expect(validateLead(paso1({ ...tcaeBase, step: 2, lead_id: "L2" })).ok).toBe(true);
    expect(
      validateLead(paso1({ ...tcaeBase, titulacion: "", step: 2, lead_id: "L2" })),
    ).toEqual({ ok: false, error: "invalid_titulacion" });
  });
});

describe("pixel gracias-reclutamiento", () => {
  it("NUNCA dispara Lead automático en gracias-reclutamiento", () => {
    expect(
      shouldFireLead({ path: "/gracias-reclutamiento", leadOk: true, alreadyFired: false }),
    ).toBe(false);
  });
});
