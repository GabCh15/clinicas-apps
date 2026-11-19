import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const page = readFileSync("src/clinics/doctor-touron/implantes.astro", "utf8");

describe("Dr. Tourón /impl", () => {
  it("usa identidad, contacto y ubicación propios", () => {
    expect(page).toContain("Dr. Tourón");
    expect(page).not.toMatch(/Clínica Dental/i);
    expect(page).toContain("Pza. de Ravella, 29 Bajo");
    expect(page).toContain("36600 Vilagarcía de Arousa, Pontevedra");
    expect(page).toContain("672 56 26 38");
    expect(page).toContain("886 29 33 60");
    expect(page).not.toContain("KP Dental");
    expect(page).not.toContain("Avenida de Asturias");
    expect(page).not.toContain("Madrid");
  });

  it("incluye el legado del Dr. Manuel Tourón y la foto entregada", () => {
    expect(page).toContain("La clínica que honra el legado del Dr. Tourón");
    expect(page).toContain("Fundada por Pablo Tourón, nieto del Dr. Manuel Tourón.");
    expect(page).toContain("tras su fallecimiento en 1960");
    expect(page).toContain("/images/doctor-touron/dr-manuel-touron.png");
  });

  it("mantiene los formularios atribuidos a la clínica y a /impl", () => {
    expect(page).toContain('const clinic = "doctor-touron"');
    expect(page).toContain('const slug = "impl"');
    expect(page.match(/<LeadForm\b/g)).toHaveLength(4);
  });
});
