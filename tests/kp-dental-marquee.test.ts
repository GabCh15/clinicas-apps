/**
 * KP Dental · carrusel de frases de la franja `kp-marquee` (S21).
 *
 * El dueño lo pidió así: "si es un carrusel que no tiene animación, arréglalo,
 * veo que tiene varias frases escondidas". El carrusel es CSS puro (nada de
 * JavaScript): la lista se duplica para que el bucle no salte y, si el sistema
 * pide menos movimiento, queda quieto pero COMPLETO (las cuatro frases visibles,
 * sin el duplicado decorativo).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

const FRASES = [
  "Dientes desgastados",
  "Dientes delanteros ausentes",
  "Dientes que se mueven",
  "Dientes con la raíz visible",
];

const PAGES = ["src/pages/moratalaz.astro", "src/pages/av-asturias.astro"];

describe("S21 · carrusel continuo en CSS", () => {
  for (const file of PAGES) {
    const page = read(file);

    it(`/  ${file}: la franja se mueve y la lista se duplica`, () => {
      // Animación declarada sobre la pista y su keyframe de bucle completo.
      expect(page).toMatch(/\.kp-marquee-track\s*\{[^}]*animation:\s*kp-marquee\s+16s\s+linear\s+infinite/);
      expect(page).toContain("@keyframes kp-marquee { to { transform: translateX(-50%); } }");
      // DOS copias de la lista completa: el recorrido de -50% encadena sin salto.
      expect(page.match(/class="kp-marquee-copy/g)).toHaveLength(2);
      expect(page.match(/\{marqueeItems\.map\(/g)).toHaveLength(2);
      // La segunda copia es decorativa para lectores de pantalla.
      expect(page).toMatch(/class="kp-marquee-copy[^"]*" aria-hidden="true">\s*\{marqueeItems\.map\(/);
      // La franja publica todas las frases y nada de JavaScript mueve la pista.
      for (const frase of FRASES) expect(page).toContain(`"${frase}"`);
      expect(page).not.toContain("marquee.scrollLeft");
      expect(page).not.toContain("requestAnimationFrame");
    });

    it(`/  ${file}: con menos movimiento queda quieto y completo`, () => {
      const reduce = /@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n  \}/.exec(page)?.[1] ?? "";
      // La pista del carrusel deja de moverse…
      expect(reduce).toMatch(/\.kp-marquee-track \{[^}]*animation: none/);
      // …y las frases se envuelven en vez de recortarse.
      expect(reduce).toMatch(/\.kp-marquee-track \{[^}]*flex-wrap: wrap/);
      expect(reduce).toMatch(/\.kp-marquee-track \{[^}]*white-space: normal/);
      // El duplicado decorativo no se repite: la lista queda completa y una vez.
      expect(reduce).toMatch(/\.kp-marquee-copy\[aria-hidden="true"\]\s*\{\s*display:\s*none/);
    });
  }
});
