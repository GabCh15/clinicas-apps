/**
 * La landing de Navidad de GOI vive en `/navidad`.
 *
 * El slug cambió de `/vecino` a `/navidad`: misma landing, misma pestaña de
 * trabajo y mismo formulario de teléfono único. `/vecino` queda como ruta
 * retirada (404 sin redirección, igual que `/implantes` → `/impl`), para no
 * dejar dos URLs públicas sirviendo la misma campaña.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  GOI_SHEET_TAB_LEADS,
  goiOrigenDeLanding,
} from "../functions/api/adapters/goi";
import { validateLead } from "../functions/api/_lib/validate";
import { allowedSlugsFor, isSlugAllowed } from "../src/config/clinic";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

const NAVIDAD_ROUTE = "src/pages/navidad.astro";
const RETIRED_ROUTE = "src/pages/vecino.astro";

/**
 * El frontmatter de una página como función de `Astro`. Vale para las rutas que
 * sólo deciden su `Response` antes de renderizar nada (los stubs 404).
 */
function frontmatter(path: string): (astro: { request: Request }) => Response | undefined {
  const block = read(path).match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!block?.[1]) throw new Error(`frontmatter no encontrado en ${path}`);
  const code = block[1].replace(/^export /gm, "");
  return new Function("Astro", code) as (astro: { request: Request }) => Response | undefined;
}

/** Respuesta real de una ruta retirada para una URL de anuncio. */
function hitRetired(pathAndQuery: string): Response {
  const response = frontmatter(RETIRED_ROUTE)({
    request: new Request(`https://clinica.example${pathAndQuery}`),
  });
  if (!(response instanceof Response)) {
    throw new Error(`${RETIRED_ROUTE} debe responder un Response`);
  }
  return response;
}

describe("GOI /navidad", () => {
  const page = read(NAVIDAD_ROUTE);

  it("sirve la landing de Navidad en /navidad y no en /vecino", () => {
    expect(existsSync(join(root, NAVIDAD_ROUTE))).toBe(true);
    expect(page).toContain("export const prerender = false");
    expect(page).toContain('const slug = "navidad"');
    // El gate de la página la deja pasar: es una ruta publicada, no un 404.
    expect(page).toContain("if (!isSlugAllowed(clinic, slug))");
    expect(page).toContain("<LandingLayout");
    expect(isSlugAllowed("goi", "navidad")).toBe(true);
    expect(isSlugAllowed("goi", "vecino")).toBe(false);
    expect(isSlugAllowed("sanchez-arranz", "navidad")).toBe(false);
  });

  it("publica una página exclusiva de GOI con el formulario de alineadores", () => {
    expect(page).toContain('import FormLeadKp from "../components/FormLeadKp.astro"');
    expect(page).toContain('instanceId="goi-vecino"');
    expect(page).toContain('submitLabel="Quiero mi valoración"');
    expect(page).toContain("nameRequired={false}");
    expect(page).toContain('errorPrompt="Déjanos tu número y te llamamos"');
    expect(page).toContain("errorPhoneOnly");
    expect(page).toContain("Recupera la salud de tu boca y disfruta de tu familia y amigos, sin incomodidad para comer ni inseguridad en estas fiestas");
    expect(page).not.toContain("Estas fiestas vuelve a disfrutar");
    expect(page).toContain("Rellena tus datos y te llamaremos en las próximas horas");
    expect(page).toContain('showEmail={false}');
    expect(page).toContain('bodyClass="min-h-screen bg-black');
    expect(page).toContain("Clínica Dental Goi · Ciudad Real");
    expect(page).toContain("Calle Alamillo Alto 4, local 2");
    expect(page).toContain("<footer");
    expect(page).toContain('href="/privacidad"');
    expect(page.match(/\/img\/goi-vecino\/[a-z-]+\.webp/g) ?? []).toHaveLength(4);
    expect(page).toContain("5 estrellas en Google, gracias a 321 personas que nos confían la salud de su sonrisa");
    expect(page).toContain('src="/img/goi-estetica/equipo-goi.webp"');
    expect(page).toContain("goi-vecino-reviews-${groupIndex + 1}");
    expect(page).toContain("https://wa.me/34687559836");
    expect(page).toContain("data-whatsapp-start");
  });

  it("la allowlist de GOI publica navidad y ya no vecino", () => {
    expect(allowedSlugsFor("goi")).toContain("navidad");
    expect(allowedSlugsFor("goi")).not.toContain("vecino");
    expect(isSlugAllowed("goi", "navidad")).toBe(true);
    expect(isSlugAllowed("goi", "vecino")).toBe(false);
  });

  it("envía la campaña a la única cola de trabajo, con el mismo servicio que alineadores", () => {
    // Navidad es una campaña de estética: comparte destino y servicio, no slug.
    expect(GOI_SHEET_TAB_LEADS).toBe("LEADS");
    expect(goiOrigenDeLanding("navidad")).toEqual({ origen: "Estética", deducido: true });
    // Preserva lo que ya hacían las otras dos campañas de estética.
    expect(goiOrigenDeLanding("alineadores")).toEqual({ origen: "Estética", deducido: true });
    expect(goiOrigenDeLanding("estetica")).toEqual({ origen: "Estética", deducido: true });
    // Un slug que nadie declaró se escribe tal cual: nunca se pierde el alta.
    expect(goiOrigenDeLanding(undefined)).toEqual({ origen: "", deducido: false });
  });

  it("exige nombre y mantiene la atribución propia de /navidad", () => {
    // Una fila con NOMBRE vacío es invisible para el ancla: el alta siguiente
    // escribe en la misma fila y la pisa. Por eso el nombre no se salta.
    const sinNombre = validateLead({
      clinic: "goi",
      slug: "navidad",
      nombre: "",
      telefono: "600123123",
      email: "",
      consent: true,
      utms: {},
    });
    expect(sinNombre.ok).toBe(false);
    if (!sinNombre.ok) expect(sinNombre.error).toBe("invalid_nombre");

    const result = validateLead({
      clinic: "goi",
      slug: "navidad",
      nombre: "Ana",
      telefono: "600123123",
      email: "",
      consent: true,
      utms: {},
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.row.slug).toBe("navidad");
      expect(result.row.nombre).toBe("Ana");
      expect(result.row.horario).toBeUndefined();
    }
  });

  it("preserva el teléfono único de alineadores", () => {
    const result = validateLead({
      clinic: "goi",
      slug: "alineadores",
      nombre: "Ana",
      telefono: "600123123",
      email: "",
      consent: true,
      utms: {},
    });

    expect(result.ok).toBe(true);
  });
});

describe("/vecino ya no existe (404, sin redirección)", () => {
  it("responde 404, no 200 ni 301", () => {
    expect(hitRetired("/vecino").status).toBe(404);
  });

  it("no manda Location ni sirve la landing", () => {
    const response = hitRetired("/vecino?utm_source=meta&utm_campaign=123");
    expect(response.status).toBe(404);
    expect(response.headers.get("Location")).toBeNull();
  });

  it("no depende de la clinica ni importa landings", () => {
    const retired = read(RETIRED_ROUTE);
    expect(retired).toContain("export const prerender = false");
    expect(retired).toContain('return new Response("Not found", { status: 404 });');
    expect(retired).not.toMatch(/CLINIC/);
    expect(retired).not.toMatch(/clinics\//);
    expect(retired).not.toContain("Location");
    expect(retired).not.toContain("FormLead");
  });
});
