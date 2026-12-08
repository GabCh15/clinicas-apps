/**
 * S4/S5 (T3) · Estándar de los botones de WhatsApp de todas las clínicas.
 *
 * Reglas que se comprueban aquí:
 * - S4 · Estándar: cada botón publicado declara DÓNDE está con `data-wa`
 *   (`flotante`, `hero`, `contacto`, `footer`, `gracias` o `dialogo`), que es lo
 *   que el componente `WhatsAppTracking` lee y envía a la hoja (S2). Las
 *   clínicas que no publican WhatsApp en su landing (Fades y Trinidad) no ganan
 *   un botón: no se inventa.
 * - S5 · Un número por clínica: el número de cada `wa.me` es el de la clínica en
 *   `WHATSAPP_NUMBERS` (src/config/clinic.ts) o una excepción declarada en el
 *   propio botón con un comentario de una línea. Ninguna clínica comparte
 *   número con otra.
 * - Se leen los ficheros como texto, igual que en `whatsapp-click`: las
 *   landings son Astro y aquí no se renderizan.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ALLOWED_CLINICS, getClinicConfig } from "../src/config/clinic";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

/** Los seis sitios del contrato (S2). */
const SITIOS = ["flotante", "hero", "contacto", "footer", "gracias", "dialogo"] as const;
type Sitio = (typeof SITIOS)[number];

/**
 * Sitio que publica cada botón, verificado sobre el repo: la landing o página
 * donde vive y la etiqueta que declara.
 */
const BOTONES: Array<{ clinic: string; path: string; sitio: Sitio; donde: string }> = [
  { clinic: "goi", path: "src/clinics/goi/implantes.astro", sitio: "flotante", donde: "/implantes" },
  { clinic: "goi", path: "src/clinics/goi/imp.astro", sitio: "contacto", donde: "/imp" },
  { clinic: "goi", path: "src/pages/navidad.astro", sitio: "flotante", donde: "/navidad" },
  { clinic: "kp-dental", path: "src/pages/moratalaz.astro", sitio: "contacto", donde: "/moratalaz" },
  { clinic: "kp-dental", path: "src/pages/av-asturias.astro", sitio: "contacto", donde: "/av-asturias" },
  { clinic: "kp-dental", path: "src/pages/profesion.astro", sitio: "contacto", donde: "/profesion" },
  { clinic: "kp-dental", path: "src/pages/gracias.astro", sitio: "dialogo", donde: "/gracias (selector de sede)" },
  { clinic: "barbara-lizaur", path: "src/clinics/barbara-lizaur/implantes.astro", sitio: "contacto", donde: "/implantes" },
  { clinic: "barbara-lizaur", path: "src/clinics/barbara-lizaur/navidad.astro", sitio: "contacto", donde: "/navidad" },
  { clinic: "barbara-lizaur", path: "src/pages/gracias.astro", sitio: "hero", donde: "/gracias" },
  { clinic: "lahera-dental", path: "src/clinics/lahera-dental/implantes.astro", sitio: "flotante", donde: "/impl" },
  { clinic: "lahera-dental", path: "src/pages/gracias.astro", sitio: "hero", donde: "/gracias" },
  { clinic: "doctor-touron", path: "src/clinics/doctor-touron/implantes.astro", sitio: "contacto", donde: "/implantes" },
  { clinic: "doctor-touron", path: "src/pages/jornada-impl-octubre.astro", sitio: "footer", donde: "/jornada-impl-octubre (pie)" },
  { clinic: "doctor-touron", path: "src/pages/jornada-impl-octubre.astro", sitio: "flotante", donde: "/jornada-impl-octubre (CTA fijo)" },
  { clinic: "doctor-touron", path: "src/components/DoctorTouronThanks.astro", sitio: "hero", donde: "/gracias" },
  { clinic: "trinidad-fonolla", path: "src/pages/gracias.astro", sitio: "hero", donde: "/gracias" },
];

/** Ficheros donde vive al menos un botón: los únicos que deben declararlo todo. */
const FICHEROS = [...new Set(BOTONES.map((boton) => boton.path))];

/**
 * Excepciones a `WHATSAPP_NUMBERS`, declaradas en el propio botón: no son el
 * WhatsApp de la clínica y por eso no viven en la configuración global.
 */
const EXCEPCIONES: Array<{ numero: string; que: string; ficheros: string[] }> = [
  {
    numero: "34914397791",
    que: "la centralita de KP Moratalaz, a propósito en /moratalaz y /profesion",
    ficheros: ["src/pages/moratalaz.astro", "src/pages/profesion.astro"],
  },
  {
    numero: "34618534177",
    que: "el móvil de la sede de Moratalaz en el selector de /gracias de KP",
    ficheros: ["src/pages/gracias.astro"],
  },
];

/** Anclas del fichero, etiqueta de apertura incluida. */
function anchorTags(src: string): string[] {
  return [...src.matchAll(/<a\b[\s\S]*?>/g)].map((match) => match[0]);
}

/** Los sitios válidos, para no aceptar una etiqueta inventada. */
function declaredSites(tag: string): string[] {
  return [...tag.matchAll(/data-wa="([^"]*)"/g)].map((match) => match[1]);
}

const CONFIG_NUMBERS = new Set(
  ALLOWED_CLINICS.map((clinic) => getClinicConfig(clinic).whatsapp).filter(
    (numero): numero is string => Boolean(numero),
  ),
);

describe("S5 · un número por clínica y una sola fuente", () => {
  it("GOI y Trinidad están en WHATSAPP_NUMBERS", () => {
    expect(getClinicConfig("goi").whatsapp).toBe("34687559836");
    expect(getClinicConfig("trinidad-fonolla").whatsapp).toBe("34655933003");
  });

  it("cada clínica tiene su número y ninguna comparte el de otra", () => {
    const numeros = ALLOWED_CLINICS.map((clinic) => getClinicConfig(clinic).whatsapp).filter(
      Boolean,
    ) as string[];
    expect(new Set(numeros).size).toBe(numeros.length);
    // Toda clínica con botón publicado publica un número real.
    for (const clinic of new Set(BOTONES.map((boton) => boton.clinic))) {
      expect(getClinicConfig(clinic).whatsapp, clinic).toMatch(/^34\d{9}$/);
    }
  });

  it("el número de cada botón es el de la config o una excepción documentada en el botón", () => {
    for (const path of FICHEROS) {
      const src = read(path);
      const numeros = [...src.matchAll(/wa\.me\/(\d+)/g)].map((match) => match[1]);
      for (const numero of numeros) {
        const excepcion = EXCEPCIONES.find((candidata) => candidata.numero === numero);
        expect(CONFIG_NUMBERS.has(numero) || excepcion !== undefined, `${path}: ${numero}`).toBe(
          true,
        );
      }
    }
  });

  it("cada excepción está declarada en el propio botón con un comentario de una línea", () => {
    for (const excepcion of EXCEPCIONES) {
      for (const path of excepcion.ficheros) {
        const declarada = read(path)
          .split("\n")
          .some(
            (linea) =>
              linea.includes(excepcion.numero) &&
              (linea.includes("//") || linea.includes("{/*")),
          );
        expect(declarada, `${path}: falta el comentario de ${excepcion.numero}`).toBe(true);
      }
    }
  });

  it("el número no se repite a mano donde ya lo da la config", () => {
    // Ficheros sin otra prueba que fije el literal: toman el número de
    // `getClinicConfig(...).whatsapp` (WHATSAPP_NUMBERS).
    const centralizados = [
      "src/clinics/goi/imp.astro",
      "src/clinics/barbara-lizaur/navidad.astro",
      "src/clinics/lahera-dental/implantes.astro",
      "src/clinics/doctor-touron/implantes.astro",
      "src/pages/jornada-impl-octubre.astro",
      "src/components/DoctorTouronThanks.astro",
    ];
    for (const path of centralizados) {
      const src = read(path);
      expect(src, path).toMatch(/config\.whatsapp|getClinicConfig|WHATSAPP/);
      expect(src, path).not.toMatch(/wa\.me\/34\d{9}/);
    }
  });
});

describe("S4 · cada botón de WhatsApp declara su sitio", () => {
  it("cada botón del inventario declara el sitio que le toca", () => {
    for (const boton of BOTONES) {
      const src = read(boton.path);
      expect(src, `${boton.donde} (${boton.path})`).toContain(`data-wa="${boton.sitio}"`);
    }
  });

  it("solo se usan los seis sitios del contrato", () => {
    for (const path of FICHEROS) {
      for (const tag of anchorTags(read(path))) {
        for (const sitio of declaredSites(tag)) {
          expect(SITIOS as readonly string[], `${path}: data-wa="${sitio}"`).toContain(sitio);
        }
      }
    }
  });

  it("toda ancla de WhatsApp declara su sitio", () => {
    for (const path of FICHEROS) {
      for (const tag of anchorTags(read(path))) {
        if (!tag.includes("wa.me") && !tag.includes("api.whatsapp.com")) continue;
        expect(declaredSites(tag), `${path}: ${tag.slice(0, 90)}`).not.toHaveLength(0);
      }
    }
  });

  it("el selector de sedes de KP: el botón que lo abre y los dos enlaces", () => {
    const gracias = read("src/pages/gracias.astro");
    const abridor = /<button\b[\s\S]*?data-kp-whatsapp-selector-open[\s\S]*?>/.exec(gracias)?.[0] ?? "";
    expect(declaredSites(abridor)).toEqual(["dialogo"]);

    const sedes = anchorTags(gracias).filter((tag) => tag.includes("data-kp-whatsapp-location"));
    expect(sedes).toHaveLength(2);
    for (const tag of sedes) expect(declaredSites(tag)).toEqual(["dialogo"]);
  });

  it("Fades y Trinidad no ganan botón en su landing: no lo publican", () => {
    for (const path of [
      "src/clinics/fades/implantes.astro",
      "src/clinics/trinidad-fonolla/implantes.astro",
    ]) {
      const src = read(path);
      expect(src, path).not.toContain("wa.me");
      expect(src, path).not.toContain("api.whatsapp.com");
    }
  });

  it("en el CTA fijo de la jornada el sitio es 'flotante', no 'footer'", () => {
    const jornada = read("src/pages/jornada-impl-octubre.astro");
    const sticky = /<a\b[^>]*class="sticky-whatsapp"[^>]*>/.exec(jornada)?.[0] ?? "";
    expect(declaredSites(sticky)).toEqual(["flotante"]);
    const enlaces = anchorTags(jornada).filter((tag) => tag.includes("href={whatsapp}"));
    expect(enlaces.map(declaredSites)).toEqual([["footer"], ["flotante"]]);
  });
});
