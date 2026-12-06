import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Archivado con la clínica: este archivo vivía en `tests/privacidad-empleo.test.ts`
// y su mitad de pacientes (`/privacidad`) sigue viva en la suite principal.
// Las rutas son las de `old/dentalara/`, que conserva la estructura original.
const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

describe("privacidad empleo: la política laboral vive en /privacidad-empleo", () => {
  it("existe y conserva el texto laboral original", () => {
    const src = read("src/pages/privacidad-empleo.astro");
    expect(src).toMatch(/formularios de empleo/);
    expect(src).toMatch(/candidatura/);
    expect(src).toMatch(/TCAE/);
    expect(src).toMatch(/bolsa de candidaturas/);
    expect(src).toMatch(/\/privacidad-empleo/);
  });

  it("las páginas de reclutamiento enlazan la política laboral", () => {
    for (const p of ["src/pages/reclutamiento-comercial.astro", "src/pages/reclutamiento-tcae.astro"]) {
      const src = read(p);
      expect(src).toContain('href="/privacidad-empleo"');
      expect(src).toContain('target="_blank"');
    }
  });

  it("el checkbox de reclutamiento enlaza su política laboral", () => {
    const src = read("src/components/FormLeadDentalara.astro");
    expect(src).toContain('href="/privacidad-empleo"');
    expect(src).toContain('target="_blank"');
    // ...pero nunca la de pacientes.
    expect(src).not.toMatch(/href="\/privacidad"/);
  });
});
