import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

describe("KP Dental · identidad visual", () => {
  const moratalaz = read("src/pages/moratalaz.astro");
  const asturias = read("src/pages/av-asturias.astro");
  const palette = read("src/styles/kp-dental-palette.css");
  const thanks = read("src/pages/gracias.astro");

  it("comparte la paleta oficial entre las dos landings", () => {
    expect(moratalaz).toContain('import "../styles/kp-dental-palette.css"');
    expect(asturias).toContain('import "../styles/kp-dental-palette.css"');
    expect(palette).toContain("#2e2e4b");
    expect(palette).toContain("#161627");
    expect(palette).toContain("#eeeef6");
  });

  it("da a KP Dental un gracias propio sin alterar su contenido", () => {
    expect(thanks).toContain('const isKpDental = clinic === "kp-dental"');
    expect(thanks).toContain('data-testid="thanks-kp-dental"');
    expect(thanks).toContain("Gracias — hemos recibido tu solicitud");
    expect(thanks).toContain("Te llamaremos para confirmar tu visita.");
    expect(thanks).toContain("Escribir por WhatsApp");
  });
});
