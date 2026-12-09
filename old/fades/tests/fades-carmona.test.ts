import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FADES_ONLY_SLUGS, isSlugAllowed } from "../src/config/clinic";
import { validateLead } from "../functions/api/_lib/validate";

const root = join(__dirname, "..");

describe("Fades /carmona", () => {
  it("es una ruta exclusiva de Fades", () => {
    expect([...FADES_ONLY_SLUGS]).toEqual(["carmona"]);
    expect(isSlugAllowed("fades", "carmona")).toBe(true);
    expect(isSlugAllowed("goi", "carmona")).toBe(false);
    expect(isSlugAllowed("sanchez-arranz", "carmona")).toBe(false);
  });

  it("monta el hero y abre el formulario atribuido en un popup", () => {
    const page = join(root, "src/pages/carmona.astro");
    const partial = join(root, "src/clinics/fades/carmona.astro");
    const image = join(root, "public/img/fades/carmona-hero.jpg");
    expect(existsSync(page)).toBe(true);
    expect(existsSync(partial)).toBe(true);
    expect(existsSync(image)).toBe(true);

    const source = readFileSync(partial, "utf8");
    expect(source).toContain('FormLeadFadesCarmona');
    expect(source).toContain('instanceId="carmona-popup"');
    expect(source).toContain('id="formulario-carmona"');
    expect(source).toContain("dialog.showModal()");
    expect(source).toContain("Quiero visitaros");
    expect(source).toContain("Utilizamos sedación consciente</h2>");
    expect(source).toContain('instanceId="carmona-inline"');
    expect(source).toContain("Clínica Dental Fades");
    expect(source).toContain("https://clinicafades.es/politica-privacidad/");
    expect(source).not.toContain("Si vives en Carmona o alrededores");
    expect(source).toContain(":global(body) { margin: 0; background: #000; }");
    expect(source).toContain("--fades-green: #328861;");
    expect(source).toContain('font: 700 1.375rem "DM Sans", sans-serif;');
    expect(source).toContain("font-size: clamp(2.25rem, 9.5vw, 3.3rem)");
    expect(source).toContain("font-size: 1rem");
    expect(source).toContain("Nadie piensa “qué ganas de ir al dentista”.");
    expect(source).toContain('<span class="headline-ending">Hasta que nos encuentra</span>');
    expect(source).toContain("h1 span { color: #70bb99; }");
    expect(source).toContain("background: #fff;");
    expect(source).toContain("color: #111512;");
  });

  it("valida el contacto inicial y exige los datos clínicos en el segundo paso", () => {
    const first = validateLead({
      clinic: "fades",
      slug: "carmona",
      nombre: "Laura García",
      telefono: "612345678",
      step: 1,
      consent: true,
    });
    expect(first.ok).toBe(true);

    const second = validateLead({
      clinic: "fades",
      slug: "carmona",
      nombre: "Laura García",
      telefono: "612345678",
      email: "laura@example.com",
      horario: "tarde",
      situacion: "Tengo dolor en una muela",
      lead_id: "fades-test",
      step: 2,
      consent: true,
    });
    expect(second.ok).toBe(true);
    if (second.ok) {
      expect(second.row.slug).toBe("carmona");
      expect(second.row.horario).toBe("tarde");
      expect(second.row.situacion).toBe("Tengo dolor en una muela");
    }

    expect(validateLead({
      clinic: "fades", slug: "carmona", nombre: "Laura García", telefono: "612345678",
      horario: "tarde", lead_id: "fades-test", step: 2, consent: true,
    })).toEqual({ ok: false, error: "invalid_situacion" });
  });
});
