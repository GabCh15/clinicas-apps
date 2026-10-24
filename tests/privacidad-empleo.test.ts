import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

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

describe("privacidad pacientes: /privacidad sin restos de empleo", () => {
  it("no menciona empleo, candidaturas, TCAE ni bolsa", () => {
    const src = read("src/pages/privacidad.astro");
    expect(src).not.toMatch(/empleo/i);
    expect(src).not.toMatch(/candidatura/i);
    expect(src).not.toMatch(/TCAE/);
    expect(src).not.toMatch(/bolsa/i);
  });

  it("incluye la cláusula de no recolección de datos de salud y el píxel de Meta", () => {
    const src = read("src/pages/privacidad.astro");
    expect(src).toContain("A través de este sitio web no se recaban historiales clínicos");
    expect(src).toContain("no se recaban historiales clínicos, diagnósticos ni datos");
    expect(src).toMatch(/píxel publicitario de Meta/);
    expect(src).toMatch(/optimización de campañas y estadísticas de contacto/);
  });
});
