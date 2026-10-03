import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * Regla anti layout-shift (guard auto-scroll WebView Meta, 2026-10-02).
 * Ver odd/tasks/viewport-inapp-fix.md.
 *
 * Toda imagen <img> del src debe llevar width+height (o width={..}/height={..})
 * para reservar su hueco antes de cargar. Sin reserva, el crecimiento tardío
 * del documento alimenta el salto automático en el IAB de IG/FB.
 * Si falla: medir el binario real y agregar las dimensiones (no inventarlas).
 */
const ROOT = process.cwd();

function astroFiles(dir: string): string[] {
  const out: string[] = [];
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) out.push(...astroFiles(p));
    else if (p.endsWith(".astro")) out.push(p);
  }
  return out;
}

function unreservedImgs(): string[] {
  const bad: string[] = [];
  for (const file of astroFiles(join(ROOT, "src"))) {
    const text = readFileSync(file, "utf8");
    const re = /<img\b[\s\S]*?\/?>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const tag = m[0];
      if (!/[\s{]width\s*[=}]/.test(tag) || !/[\s{]height\s*[=}]/.test(tag)) {
        bad.push(`${file} :: ${tag.slice(0, 120).replace(/\s+/g, " ")}`);
      }
    }
  }
  return bad;
}

describe("regla: toda <img> reserva su hueco (width+height)", () => {
  it("ningún <img> de src va sin dimensiones", () => {
    expect(unreservedImgs()).toEqual([]);
  });
});
