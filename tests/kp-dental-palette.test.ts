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
    expect(thanks).toContain("Hemos recibido tus datos");
    expect(thanks).toContain("confirmar vuestra valoración y resolver cualquier duda sobre tu valoración");
    expect(thanks).toContain("haremos tres intentos de llamada");
    expect(thanks).toContain("bg-[#FFF8DD]");
    expect(thanks).toContain("escríbenos ahora por WhatsApp");
    expect(thanks).toContain("bg-[#25D366]");
    expect(thanks).toContain("Te llamaremos para confirmar tu visita.");
    expect(thanks).toContain("Escribir por WhatsApp");
    expect(thanks).toContain("Te estamos redirigiendo a WhatsApp");
    expect(thanks).toContain("Tenemos dos sedes, ¿cuál te queda más cerca?");
    expect(thanks).toContain('id="kp-whatsapp-selector-title"');
    expect(thanks.match(/text-\[21px\]/g)).toHaveLength(2);
    expect(thanks).toContain('href="https://wa.me/34618534177"');
    expect(thanks).toContain('data-kp-whatsapp-location="moratalaz"');
    expect(thanks).toContain('href="https://wa.me/34609528059"');
    expect(thanks).toContain('data-kp-whatsapp-location="chamartin"');
    expect(thanks).not.toContain("animate-spin");
    expect(thanks).toContain("bg-[#161627]/50");
    expect(thanks).toContain("backdrop-blur-2xl");
    expect(thanks).toContain("kp-whatsapp-loader");
    expect(thanks).toContain("kpWhatsappLoaderSpin");
    expect(thanks).toContain("window.setTimeout");
    expect(thanks).toContain("}, 6000)");
    expect(thanks).toContain("chamartin.target = \"_self\"");
    expect(thanks).toContain("chamartin.click()");
  });
});
