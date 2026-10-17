import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isSlugAllowed } from "../src/config/clinic";
import { validateLead } from "../functions/api/_lib/validate";
import { resolveSanchezTab, SANCHEZ_TAB_VUELTA_COLE } from "../functions/api/adapters/sanchez-arranz";

const root = join(__dirname, "..");

describe("Sánchez Arranz /estetica", () => {
  it("existe solo para Sánchez Arranz y monta los formularios de valoración", () => {
    const file = join(root, "src/pages/estetica.astro");
    expect(existsSync(file)).toBe(true);
    const source = readFileSync(file, "utf8");
    expect(source).toContain('slug: "estetica"');
    expect(source).toContain('instanceId="estetica-hero"');
    expect(source).toContain('instanceId="estetica-final"');
    expect(source).not.toContain("showEdadRadio");
    expect(source).toContain('nombrePlaceholder: "Dinos tu nombre y apellido"');
    expect(source).toContain('emailPlaceholder: "Tu email (opcional)"');
    expect(source).toContain("consultaRows: 2");
    expect(source).toContain("fields: { hijo: false, consulta: true }");
    expect(isSlugAllowed("sanchez-arranz", "estetica")).toBe(true);
    expect(isSlugAllowed("goi", "estetica")).toBe(false);
  });

  it("exige nombre, permite email vacío y no exige edad", () => {
    const result = validateLead({
      clinic: "sanchez-arranz",
      nombre: "Laura García",
      telefono: "612345678",
      email: "",
      slug: "estetica",
      consent: true,
    });
    expect(result.ok).toBe(true);
    expect(resolveSanchezTab({ slug: "estetica" })).toBe(SANCHEZ_TAB_VUELTA_COLE);

    const withoutName = validateLead({
      clinic: "sanchez-arranz",
      nombre: "",
      telefono: "612345678",
      email: "",
      slug: "estetica",
      consent: true,
    });
    expect(withoutName).toEqual({ ok: false, error: "invalid_nombre" });
  });
});
