/**
 * `/impl` es la ruta real de la landing de implantes y el antiguo `/implantes`
 * (el que siguen usando los anuncios vivos) sólo redirige a ella.
 *
 * El redirect se comprueba de verdad: se ejecuta el frontmatter de la página con
 * un `Astro` mínimo y se mira el `Response` que sale, no el texto del archivo.
 */
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

const IMPL_ROUTE = "src/pages/impl.astro";
const LEGACY_ROUTE = "src/pages/implantes.astro";

/** Clínica -> componente que el router monta para ella. */
const CLINIC_LANDINGS: Record<string, string> = {
  "sanchez-arranz": "SanchezImplantes",
  fades: "FadesImplantes",
  "doctor-touron": "DoctorTouronImplantes",
  "barbara-lizaur": "BarbaraLizaurImplantes",
  "trinidad-fonolla": "TrinidadFonollaImplantes",
  dentalara: "DentalaraImplantes",
  template: "TemplateImplantes",
};

const impl = read(IMPL_ROUTE);
const legacy = read(LEGACY_ROUTE);

/**
 * El frontmatter de una página como función de `Astro`. Basta para una ruta que
 * sólo decide su `Response` antes de renderizar nada.
 */
function frontmatter(path: string): (astro: { request: Request }) => Response | undefined {
  const block = read(path).match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!block?.[1]) throw new Error(`frontmatter no encontrado en ${path}`);
  const code = block[1].replace(/^export /gm, "");
  return new Function("Astro", code) as (astro: { request: Request }) => Response | undefined;
}

/** Respuesta real de la ruta vieja para una URL de anuncio. */
function hitLegacy(pathAndQuery: string): Response {
  const response = frontmatter(LEGACY_ROUTE)({
    request: new Request(`https://clinica.example${pathAndQuery}`),
  });
  if (!(response instanceof Response)) {
    throw new Error(`${LEGACY_ROUTE} debe responder un Response`);
  }
  return response;
}

/** La allowlist del router, tal y como la declara el propio router. */
function routerAllowlist(): string[] {
  const start = impl.indexOf("const IMPLANTES_CLINICS");
  const block = impl.slice(start, impl.indexOf("];", start));
  return (block.match(/"([a-z-]+)"/g) ?? []).map((entry) => entry.replace(/"/g, ""));
}

describe("/impl es la landing de implantes (ruta real)", () => {
  it("existe la ruta estática /impl, así que el catch-all [slug].astro no la sirve", () => {
    expect(existsSync(join(root, IMPL_ROUTE))).toBe(true);
    expect(impl).toContain("prerender = false");
  });

  it("no es la plantilla genérica: monta las landings, no FormLead", () => {
    // La plantilla vieja (catch-all) era justo esto: layout + FormLead genérico.
    expect(impl).not.toContain("FormLead");
    expect(impl).not.toContain("LandingLayout");
    expect(impl).not.toContain("config.copy.headline");
    expect(impl).toMatch(/clinics\/sanchez-arranz\/implantes/);
  });

  it("conserva el router por CLINIC: mismas clínicas y las mismas ramas", () => {
    expect([...routerAllowlist()].sort()).toEqual([...Object.keys(CLINIC_LANDINGS)].sort());
    for (const [clinic, component] of Object.entries(CLINIC_LANDINGS)) {
      expect(impl, `clinic ${clinic}`).toContain(`clinic === "${clinic}" ? <${component} />`);
    }
    // La última rama no renderiza nada: una clínica sin landing no hereda otra.
    expect(impl).toMatch(/: null\}\s*$/);
  });

  it("GOI sigue sin publicar implantes: 404 antes de cualquier render", () => {
    const guard = impl.indexOf('if (clinic === "goi") return new Response("Not found"');
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(impl.indexOf("{clinic ==="));
  });

  it("una clínica no listada recibe 404 (no la landing de otra)", () => {
    const guard = impl.indexOf("if (!IMPLANTES_CLINICS.includes(clinic))");
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(impl.indexOf("{clinic ==="));
    expect(impl.slice(guard)).toMatch(/return new Response\("Not found", \{ status: 404 \}\);/);
  });
});

describe("/implantes redirige a /impl (el anuncio no cambia de dominio)", () => {
  it("responde 301, no 200 ni 404", () => {
    const response = hitLegacy("/implantes");
    expect(response.status).toBe(301);
  });

  it("el anuncio de Meta aterriza en /impl con sus parámetros intactos", () => {
    const response = hitLegacy("/implantes?utm_source=meta&utm_campaign=123");
    expect(response.status).toBe(301);
    expect(response.headers.get("Location")).toBe("/impl?utm_source=meta&utm_campaign=123");
  });

  it("conserva la query completa: fbclid, medium, content, term y valores codificados", () => {
    const query =
      "?utm_source=meta&utm_medium=cpc&utm_campaign=implantes%20madrid&utm_content=video-a&fbclid=IwAR123&utm_term=cl%C3%ADnica";
    const response = hitLegacy(`/implantes${query}`);
    expect(response.headers.get("Location")).toBe(`/impl${query}`);
  });

  it("sin query string va a /impl a secas", () => {
    expect(hitLegacy("/implantes").headers.get("Location")).toBe("/impl");
  });

  it("la redirección no depende de la clínica: cualquiera cae en su /impl", () => {
    expect(legacy).not.toMatch(/CLINIC/);
    expect(legacy).not.toMatch(/import\.meta\.env/);
    expect(legacy).not.toMatch(/clinics\//);
  });

  it("deja de renderizar la landing (sin import de parciales ni plantilla)", () => {
    expect(legacy).not.toMatch(/<[A-Z]\w*Implantes/);
    expect(legacy).not.toContain("FormLead");
    expect(legacy).not.toContain("LandingLayout");
  });
});
