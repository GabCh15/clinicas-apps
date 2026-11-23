import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Las dos fichas de clínica que siguen en andamiaje están publicadas en /impl y
// no pueden aludir a ningún tratamiento: Meta lee esas páginas y una ficha dental
// que anuncia implantes dispara la restricción de datos de salud. Se comprueba lo
// que el rastreador ve, no los comentarios del archivo.
const fichas = {
  fades: readFileSync("src/clinics/fades/implantes.astro", "utf8"),
  "trinidad-fonolla": readFileSync("src/clinics/trinidad-fonolla/implantes.astro", "utf8"),
};

describe("Fichas en andamiaje · sin vocabulario de tratamiento", () => {
  for (const [clinica, codigo] of Object.entries(fichas)) {
    it(`${clinica}: el título y la descripción no nombran implantes`, () => {
      const titulo = codigo.match(/title="([^"]*)"/)?.[1] ?? "";
      const descripcion = codigo.match(/description="([^"]*)"/)?.[1] ?? "";
      expect(titulo).not.toMatch(/implante/i);
      expect(descripcion).not.toMatch(/implante/i);
      expect(titulo).not.toMatch(/TODO/i);
      expect(descripcion).not.toMatch(/TODO/i);
      expect(titulo.length).toBeGreaterThan(3);
    });

    it(`${clinica}: no publica un WhatsApp de relleno`, () => {
      expect(codigo).not.toContain("34000000000");
      expect(codigo).not.toContain("wa.me/34000000000");
    });
  }
});
