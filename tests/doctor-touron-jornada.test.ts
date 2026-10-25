import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { validateLead } from "../functions/api/_lib/validate";
import {
  resolveDoctorTouronCampaign,
  leadRowToAppendValues,
} from "../functions/api/adapters/doctor-touron";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

describe("doctor touron jornada-implantes-octubre", () => {
  it("el formulario envía slug fijo jornada-implantes-octubre", () => {
    const src = read("src/components/FormLeadTouron.astro");
    expect(src).toContain('slug: "jornada-implantes-octubre"');
  });

  it("email opcional en el formulario (sin required, con placeholder)", () => {
    const src = read("src/components/FormLeadTouron.astro");
    expect(src).toContain('placeholder="Tu email (opcional)"');
    expect(src).not.toMatch(/name="email"[^>]*required/);
  });

  it("validate acepta el slug y lo guarda en la fila; email opcional", () => {
    const r = validateLead({
      clinic: "doctor-touron",
      slug: "jornada-implantes-octubre",
      nombre: "Ana",
      telefono: "612345678",
      horario: "manana",
      consent: true,
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.row.slug).toBe("jornada-implantes-octubre");
      expect(r.row.email).toBeUndefined();
    }
  });

  it("CAMPAÑA usa utm_campaign y si no hay, el slug (sin mezclar orígenes)", () => {
    const base = { nombre: "Ana", telefono: "612345678", consent: true as const, clinic: "doctor-touron", utms: {} };
    expect(resolveDoctorTouronCampaign({ ...base, slug: "jornada-implantes-octubre" })).toBe("jornada-implantes-octubre");
    expect(
      resolveDoctorTouronCampaign({ ...base, slug: "jornada-implantes-octubre", utms: { utm_campaign: "oct-meta" } }),
    ).toBe("oct-meta");
    expect(resolveDoctorTouronCampaign({ ...base })).toBe("");
  });

  it("la fila serializada lleva la campaña resuelta en la última columna", () => {
    const row = {
      nombre: "Ana",
      telefono: "612345678",
      consent: true as const,
      clinic: "doctor-touron",
      utms: {},
      slug: "jornada-implantes-octubre",
    };
    expect(leadRowToAppendValues(row, "F")[5]).toBe("jornada-implantes-octubre");
  });
});
