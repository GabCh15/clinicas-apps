import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

const page = read("src/pages/implantes.astro");

describe("GOI ya no publica /implantes", () => {
  it("la ruta responde 404 para la clínica goi", () => {
    expect(page).toContain('if (clinic === "goi") return new Response("Not found", { status: 404 });');
  });

  it("el 404 se decide antes de renderizar cualquier landing", () => {
    const guard = page.indexOf('if (clinic === "goi") return new Response("Not found"');
    const render = page.indexOf("{clinic ===");
    expect(guard).toBeGreaterThan(-1);
    expect(render).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(render);
  });

  it("el resto de las clínicas sigue cableada a su propia landing", () => {
    for (const clinic of ["sanchez-arranz", "fades", "doctor-touron", "dentalara", "trinidad-fonolla", "barbara-lizaur"]) {
      expect(page).toContain(`clinic === "${clinic}"`);
    }
  });

  it("el componente de GOI se conserva para no romper las pruebas visuales", () => {
    expect(existsSync(join(root, "src/clinics/goi/implantes.astro"))).toBe(true);
  });

  it("el flujo de peques queda intacto", () => {
    const peques = read("src/pages/peques.astro");
    expect(peques).toContain("goi");
    expect(peques).toContain("404");
  });
});
