import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { goiLeadsCells } from "../functions/api/adapters/goi";
import { extractPequesAge } from "../functions/api/_lib/peques";
import { handleLeadRequest } from "../functions/api/lead";
import { validateLead } from "../functions/api/_lib/validate";
import { shouldFireLead } from "../src/lib/lead";

const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), "utf8");

describe("GOI /peques", () => {
  it("expone una landing GOI con la foto del equipo y el formulario infantil", () => {
    const page = read("src/pages/peques.astro");
    expect(page).toContain("No tenemos miedo de decir que");
    expect(page).toContain("tus peques");
    expect(page).toContain("FormLeadGoiPeques");
    expect(page.match(/<FormLeadGoiPeques/g)).toHaveLength(2);
    expect(page).toContain('instanceId="cierre"');
    expect(page).not.toContain("Una visita pensada para ellos");
    expect(page).not.toContain("Odontopediatría en Ciudad Real");
    expect(page).toContain("https://clinicadentalgoi.es/aviso-legal/");
    expect(page).toContain("https://clinicadentalgoi.es/politica-de-privacidad/");
    expect(page).toContain("https://clinicadentalgoi.es/politica-de-cookies/");
    expect(page).toContain("/img/goi-peques/equipo-odontopediatria.png");
    expect(existsSync(join(root, "public/img/goi-peques/equipo-odontopediatria.png"))).toBe(true);
    expect(page).not.toContain("/img/goi-peques/kid-");
  });

  it("envía hijo con slug peques y no muestra el campo horario", () => {
    const form = read("src/components/FormLeadGoiPeques.astro");
    expect(form).toContain('name="hijo"');
    expect(form).toContain('slug: "peques"');
    expect(form).not.toContain('name="horario"');
    expect(form).toContain('name="consent" type="hidden" value="on"');
    expect(form).toContain("Al enviar este formulario aceptas nuestra");
    expect(form).not.toContain('type="checkbox"');
    expect(form).toContain("data-child-field");
    expect(form).toContain("const show = nombreOk && telefonoOk && emailOk");
    expect(form).toContain("border-radius: 10px");
    expect(form).toContain("padding: 0.41rem 0.9375rem");
  });

  it("deja nombre y edad del peque en DETALLE y el servicio en ORIGEN", () => {
    const cells = goiLeadsCells({
      clinic: "goi",
      slug: "peques",
      nombre: "Laura",
      telefono: "600123123",
      email: "laura@example.com",
      hijo: "Leo, 7 años",
      consent: true,
      utms: {},
    }, "2026-11-03T00:00:00.000Z");

    // La columna del peque vive en DETALLE (texto legible para la clínica); las
    // columnas de la propia clínica no se tocan.
    expect(cells["DETALLE"]).toBe("Peque: Leo, 7 años");
    expect(cells["NOMBRE"]).toBe("Laura");
    expect(cells["TELEFONO"]).toBe("'600123123");
    expect(cells["ORIGEN"]).toBe("Peques");
    expect(cells["MOTIVO DE CONSULTA"]).toBeUndefined();
  });

  it("extrae una edad pediátrica y exige número en GOI peques sin horario", () => {
    expect(extractPequesAge("Leo, 7 años")).toBe(7);
    expect(extractPequesAge("Ana 8")).toBe(8);
    expect(extractPequesAge("Sin edad")).toBeUndefined();

    const base = {
      clinic: "goi",
      slug: "peques",
      nombre: "Laura",
      telefono: "600123123",
      consent: true,
      utms: {},
    };
    expect(validateLead({ ...base, hijo: "Leo, 7 años" }).ok).toBe(true);
    expect(validateLead({ ...base, hijo: "Leo" })).toEqual({ ok: false, error: "invalid_hijo" });
  });

  it("redirige <8 a /gracias-peques y 8+ al gracias normal tras persistir", async () => {
    const redirects: string[] = [];
    const adapter = {
      async persistLead() {
        redirects.push("persisted");
      },
    };
    const base = {
      clinic: "goi",
      slug: "peques",
      nombre: "Laura",
      telefono: "600123123",
      consent: true,
      utms: {},
    };

    const seven = await handleLeadRequest({ ...base, hijo: "Leo, 7 años" }, { SHEETS_MOCK: "1" }, adapter);
    const eight = await handleLeadRequest({ ...base, hijo: "Leo, 8 años" }, { SHEETS_MOCK: "1" }, adapter);
    const nine = await handleLeadRequest({ ...base, hijo: "Leo, 9 años" }, { SHEETS_MOCK: "1" }, adapter);

    expect(redirects).toHaveLength(3);
    expect(seven.json.redirect).toBe("/gracias-peques");
    expect(eight.json.redirect).toBe("/gracias?lead_ok=1");
    expect(nine.json.redirect).toBe("/gracias?lead_ok=1");
    expect(existsSync(join(root, "src/pages/gracias-peques.astro"))).toBe(true);
    expect(read("src/pages/gracias-peques.astro")).toContain('import Gracias from "./gracias.astro"');
    expect(shouldFireLead({ path: "/gracias-peques", leadOk: true, alreadyFired: false })).toBe(false);
  });
});
