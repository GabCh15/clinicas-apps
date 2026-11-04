import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isSlugAllowed } from "../src/config/clinic";
import { validateLead } from "../functions/api/_lib/validate";

const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), "utf8");

describe("GOI /estetica", () => {
  it("la ruta compartida conserva Sánchez y monta la landing GOI", () => {
    const route = read("src/pages/estetica.astro");
    const goi = read("src/clinics/goi/estetica.astro");

    expect(route).toContain('import GoiEstetica from "../clinics/goi/estetica.astro"');
    expect(route).toContain('clinic === "goi" ? <GoiEstetica />');
    expect(route).toContain('instanceId="estetica-hero"');
    expect(goi).toContain("Tú sabes qué es");
    expect(goi).toContain("la haría perfecta");
    expect(goi).toContain('slug = "estetica"');
    expect(goi).toContain('fields: { hijo: false, horario: true }');
    expect(goi).toContain("La clínica dental en Ciudad Real donde el estándar es la excelencia");
    expect(goi).toContain('/img/goi-estetica/equipo-goi.webp');
    expect(goi).toContain('instanceId="goi-estetica-resultados"');
    expect(goi).toContain('instanceId="goi-estetica-equipo"');
    expect(goi).toContain("Esto es lo que puedes conseguir");
    expect(goi.match(/\/img\/goi-estetica\/antes-despues-[1-4]\.webp/g)).toHaveLength(4);
    expect(goi).toContain('nombre: "Helena D."');
    expect(goi).not.toContain("https://share.google/");
    expect(isSlugAllowed("goi", "estetica")).toBe(true);
    expect(isSlugAllowed("sanchez-arranz", "estetica")).toBe(true);
    expect(isSlugAllowed("fades", "estetica")).toBe(false);
  });

  it("duplica la landing en /alineadores con atribución propia y acceso exclusivo de GOI", () => {
    const page = read("src/pages/alineadores.astro");
    const landing = read("src/clinics/goi/estetica.astro");

    expect(page).toContain('import GoiEstetica from "../clinics/goi/estetica.astro"');
    expect(page).toContain('slug="alineadores"');
    expect(page).toContain('headline="Tú sabes exactamente cuáles son los dientes que hacen que tu sonrisa no se vea armónica"');
    expect(landing).toContain('slug?: "estetica" | "alineadores"');
    expect(landing).toContain('"Dientes torcidos", "Dientes montados", "Dientes separados", "Mandíbula que no encaja"');
    expect(isSlugAllowed("goi", "alineadores")).toBe(true);
    expect(isSlugAllowed("sanchez-arranz", "alineadores")).toBe(false);
    expect(isSlugAllowed("fades", "alineadores")).toBe(false);
  });

  it("el formulario GOI exige horario y acepta email vacío", () => {
    const result = validateLead({
      clinic: "goi",
      slug: "estetica",
      nombre: "Laura",
      telefono: "600123123",
      email: "",
      horario: "tarde",
      consent: true,
      utms: {},
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.row.slug).toBe("estetica");
      expect(result.row.horario).toBe("tarde");
    }
  });
});
