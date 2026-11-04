import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isSlugAllowed } from "../src/config/clinic";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

const config = read("src/config/clinic.ts");
const page = read("src/pages/gracias-trinidad-fonolla.astro");

describe("píxel de trinidad-fonolla", () => {
  it("declara el píxel 1032305189135226 y ya no es un placeholder", () => {
    expect(config).toContain('"trinidad-fonolla": process.env.PIXEL_ID_TRINIDAD_FONOLLA ?? "1032305189135226"');
    expect(config).not.toContain("PIXEL_TRINIDAD_FONOLLA_PLACEHOLDER");
  });

  it("sólo la propia clínica sirve la página y el resto responde 404", () => {
    expect(isSlugAllowed("trinidad-fonolla", "gracias-trinidad-fonolla")).toBe(true);
    for (const other of ["goi", "fades", "sanchez-arranz", "dentalara", "doctor-touron", "barbara-lizaur"]) {
      expect(isSlugAllowed(other, "gracias-trinidad-fonolla")).toBe(false);
    }
  });
});

describe("script del píxel servido al navegador", () => {
  it("no lleva vocabulario del sector: lo lee el rastreador de Meta", () => {
    // PixelManager es is:inline: sus comentarios viajan en el HTML servido.
    const pixel = read("src/components/PixelManager.astro");
    const banned = ["implante", "ortodoncia", "periodoncia", "endodoncia", "bruxismo", "encía", "muela", "cirugía", "prótesis", "carilla", "tratamiento", "valoración", "presupuesto", "clínica", "dental", "dentista", "paciente"];
    for (const word of banned) {
      expect(pixel.toLowerCase()).not.toContain(word);
    }
  });

  it("sigue reconociendo las rutas de conversión", () => {
    const pixel = read("src/components/PixelManager.astro");
    expect(pixel).toContain('clean === "/gracias"');
    expect(pixel).toContain('clean === "/gracias-reclutamiento"');
    expect(pixel).toContain('window.fbq("trackCustom", "user_lead")');
    expect(pixel).toContain('window.fbq("track", "SubmitApplication")');
  });
});

describe("página de gracias mínima de trinidad-fonolla", () => {
  it("se renderiza en el servidor y corta con 404 fuera de su clínica", () => {
    expect(page).toContain("export const prerender = false;");
    expect(page).toContain("isSlugAllowed(clinic, slug)");
    expect(page).toContain('return new Response("Not found", { status: 404 })');
  });

  it("fuerza el envío de user_lead al píxel de la clínica", () => {
    expect(page).toContain('window.fbq("trackCustom", "user_lead")');
    expect(page).toContain("window.fbq(\"init\", pixelId)");
    expect(page).toContain("pixelId={config.pixelId}");
  });

  it("dispara una sola vez por sesión con un guard propio", () => {
    expect(page).toContain("tf_lead_fired");
    expect(page).not.toContain('"lead_fired"');
  });

  it("no contiene vocabulario clínico ni formulario", () => {
    // Sólo el marcado: el frontmatter son comentarios de implementación.
    const markup = page.replace(/^---[\s\S]*?\n---/, "");
    const banned = [
      "implante",
      "ortodoncia",
      "periodoncia",
      "endodoncia",
      "bruxismo",
      "encía",
      "muela",
      "cirugía",
      "prótesis",
      "carilla",
      "tratamiento",
      "valoración",
      "presupuesto",
      "clínica",
      "dental",
      "dentista",
      "paciente",
    ];
    for (const word of banned) {
      expect(markup.toLowerCase()).not.toContain(word);
    }
    expect(markup).not.toContain("<form");
    expect(markup).not.toContain("<input");
  });
});
