/**
 * Strict slug allowlist (2026-12): `[slug].astro` catches every unmatched path,
 * so its guard used to render a generic lead form for ANY invented slug
 * (/vecinos, /cualquier-cosa, /inventada-123 answered 200 with a working form).
 *
 * The allowlist is now closed per clinic: a slug that is not published by that
 * clinic is not a route. `isSlugAllowed` is also the gate of the dedicated
 * pages (`moratalaz`, `av-asturias`, `navidad`, `alineadores`, `profesion`,
 * `reclutamiento-*`, `gracias-trinidad-fonolla`), so every published slug stays
 * listed even though its own page is the one that serves it.
 */
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { SLUGS_BY_CLINIC, allowedSlugsFor, isSlugAllowed } from "../src/config/clinic";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

/** Slugs nobody published: the invented paths that answered 200 live. */
const INVENTED_SLUGS = [
  "vecinos",
  "cualquier-cosa",
  "inventada-123",
  "slug-inventado",
  "no-existe",
];

const CLINICS = Object.keys(SLUGS_BY_CLINIC);

describe("isSlugAllowed rejects every slug the clinic does not publish", () => {
  it.each(["goi", "kp-dental", "fades", "trinidad-fonolla"])(
    "%s answers 404 for an invented slug",
    (clinic) => {
      for (const slug of INVENTED_SLUGS) {
        expect(isSlugAllowed(clinic, slug), `${clinic}/${slug}`).toBe(false);
      }
    },
  );

  it.each(CLINICS)("%s: no slug and empty slug are not routes", (clinic) => {
    expect(isSlugAllowed(clinic, undefined)).toBe(false);
    expect(isSlugAllowed(clinic, "")).toBe(false);
  });

  it.each(CLINICS)("%s: every allowlisted slug is allowed", (clinic) => {
    const slugs = allowedSlugsFor(clinic);
    for (const slug of slugs) {
      expect(isSlugAllowed(clinic, slug), `${clinic}/${slug}`).toBe(true);
    }
  });

  it.each(CLINICS)("%s: slugs of another clinic stay closed", (clinic) => {
    const own = new Set(allowedSlugsFor(clinic));
    for (const other of CLINICS) {
      if (other === clinic) continue;
      for (const slug of SLUGS_BY_CLINIC[other]) {
        // `estetica` is the one slug two clinics publish on purpose.
        if (own.has(slug)) continue;
        expect(isSlugAllowed(clinic, slug), `${clinic}/${slug} (${other})`).toBe(false);
      }
    }
  });

  it("keeps the live routes of every clinic", () => {
    const live: Array<[string, string]> = [
      ["goi", "alineadores"],
      ["goi", "navidad"],
      ["goi", "estetica"],
      ["sanchez-arranz", "estetica"],
      ["sanchez-arranz", "vuelta-cole"],
      ["sanchez-arranz", "lp-a1-no-esperes-a-que-empeore"],
      ["sanchez-arranz", "lp-a2-vuelve-a-sonreir"],
      ["sanchez-arranz", "lp-a3-solucion-rapida"],
      ["sanchez-arranz", "lp-a4-especialista-que-acompana"],
      ["kp-dental", "moratalaz"],
      ["kp-dental", "av-asturias"],
      ["fades", "carmona"],
      ["trinidad-fonolla", "gracias-trinidad-fonolla"],
      ["trinidad-fonolla", "gracias-cordoba"],
      ["trinidad-fonolla", "preguntas"],
      ["trinidad-fonolla", "sonrisa"],
      ["dentalara", "reclutamiento-comercial"],
      ["dentalara", "reclutamiento-tcae"],
      ["dentalara", "gracias-reclutamiento"],
    ];
    for (const [clinic, slug] of live) {
      expect(isSlugAllowed(clinic, slug), `${clinic}/${slug}`).toBe(true);
    }
  });

  it("retired routes are no longer published by anyone", () => {
    // `/implantes` is a 404 page (its landing lives at `/impl`),
    // `/jornada-infantil` + `/tkp-implantes` were retired long ago, and the
    // GOI Christmas landing moved from `/vecino` to `/navidad`.
    for (const clinic of CLINICS) {
      for (const slug of ["implantes", "jornada-infantil", "tkp-implantes", "vecino"]) {
        expect(isSlugAllowed(clinic, slug), `${clinic}/${slug}`).toBe(false);
      }
    }
  });
});

describe("[slug].astro can only answer 404", () => {
  it("every published slug has its own dedicated page", () => {
    // Dedicated pages win over the dynamic route, so this also proves that no
    // legitimate route reaches `[slug].astro`: whatever arrives there is
    // unknown and the guard answers 404.
    for (const clinic of CLINICS) {
      for (const slug of SLUGS_BY_CLINIC[clinic]) {
        expect(existsSync(join(root, "src/pages", `${slug}.astro`)), `${slug} (${clinic})`).toBe(
          true,
        );
      }
    }
  });

  it("returns 404 before rendering anything", () => {
    const page = read("src/pages/[slug].astro");
    const guard = page.indexOf("if (!isSlugAllowed(clinic, slug))");
    const render = page.indexOf("<LandingLayout");

    expect(guard).toBeGreaterThan(-1);
    expect(render).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(render);
    expect(page.slice(guard, render)).toContain('new Response("Not found", { status: 404 })');
    // The form is only reachable after the guard: no invented slug can post a lead.
    expect(page.indexOf("<FormLead")).toBeGreaterThan(render);
  });
});
