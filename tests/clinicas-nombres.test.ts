/**
 * Los nombres de clínica existen dos veces: el que publica su política de
 * privacidad (`PRIVACY_CONTROLLERS`) y el que sale en el correo de aviso. Hoy
 * coinciden; esta prueba existe para que sigan coincidiendo.
 */
import { describe, expect, it } from "vitest";
import { PRIVACY_CONTROLLERS } from "../src/lib/privacy";
import { nombreClinica } from "../functions/api/_lib/leadEmail";

/**
 * La política necesita la razón social («CLINICA DENTAL KP SL») y el correo el
 * nombre comercial («Clínica Dental KP»). Se comparan sin forma jurídica, sin
 * mayúsculas y sin acentos: lo que tiene que coincidir es la marca.
 */
export function normalizarNombre(nombre: string): string {
  return nombre
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\b(s\.?\s?l\.?|s\.?\s?a\.?|sociedad limitada)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

describe("nombre comercial por clínica", () => {
  it("el correo usa el mismo nombre que publica la política de privacidad", () => {
    const discrepancias = Object.entries(PRIVACY_CONTROLLERS)
      .map(([clinic, datos]) => ({
        clinic,
        privacidad: (datos as { name?: string }).name,
        correo: nombreClinica(clinic),
      }))
      .filter((fila) => fila.privacidad && normalizarNombre(fila.privacidad) !== normalizarNombre(fila.correo));

    expect(discrepancias).toEqual([]);
  });

  it("cubre las ocho clínicas: ninguna cae al slug como nombre", () => {
    const clinicas = [
      "goi",
      "sanchez-arranz",
      "dentalara",
      "fades",
      "doctor-touron",
      "trinidad-fonolla",
      "barbara-lizaur",
      "kp-dental",
    ];
    for (const clinic of clinicas) {
      expect(nombreClinica(clinic), clinic).not.toBe(clinic);
      expect(nombreClinica(clinic), clinic).toMatch(/Clínica|CLINICA/);
    }
  });

  it("la normalización ignora la forma jurídica pero no el nombre de marca", () => {
    expect(normalizarNombre("CLINICA DENTAL KP SL")).toBe(normalizarNombre("Clínica Dental KP"));
    expect(normalizarNombre("Clínica Dental Goi")).not.toBe(normalizarNombre("Clínica Dental Fades"));
  });
});
