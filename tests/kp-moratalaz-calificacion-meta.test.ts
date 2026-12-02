import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { calificaParaMeta } from "../functions/api/_lib/calificacion";
import {
  esPaso2ConCalificacion,
  GRACIAS_SIN_CONVERSION,
  sedeKpConFinanciacion,
} from "../functions/api/lead";

const pixelManager = readFileSync("src/components/PixelManager.astro", "utf8");
const paginaSinConversion = readFileSync("src/pages/gracias-financiacion.astro", "utf8");
const paginaGracias = readFileSync("src/pages/gracias.astro", "utf8");
const layout = readFileSync("src/layouts/LandingLayout.astro", "utf8");

describe("Moratalaz · qué lead merece llegar a Meta", () => {
  it("pago al contado siempre califica", () => {
    expect(calificaParaMeta({ forma_pago: "pago-unico" })).toBe(true);
  });

  it("a plazos califica desde 150 €/mes en adelante", () => {
    expect(calificaParaMeta({ forma_pago: "mensualidades", cuota_mensual: "150-400" })).toBe(true);
    expect(calificaParaMeta({ forma_pago: "mensualidades", cuota_mensual: "mas-400" })).toBe(true);
  });

  it("a plazos por debajo de 150 €/mes no califica", () => {
    expect(calificaParaMeta({ forma_pago: "mensualidades", cuota_mensual: "menos-150" })).toBe(false);
  });

  it("quien dice que ahora no puede pagar no califica", () => {
    expect(calificaParaMeta({ forma_pago: "ahora-no" })).toBe(false);
  });

  it("un dato que no reconocemos no califica: ante la duda no se ensucia el píxel", () => {
    expect(calificaParaMeta({})).toBe(false);
    expect(calificaParaMeta({ forma_pago: "mensualidades" })).toBe(false);
    expect(calificaParaMeta({ forma_pago: "lo-que-sea" })).toBe(false);
  });
});

describe("Moratalaz · página de gracias sin conversión", () => {
  it("no incluye el píxel ni ninguna ruta de conversión", () => {
    expect(paginaSinConversion).not.toContain("import PixelManager");
    expect(paginaSinConversion).not.toContain("<PixelManager");
    expect(paginaSinConversion).not.toContain("fbq");
    expect(pixelManager).not.toContain('"/gracias-financiacion"');
  });

  it("la ruta de destino es la neutra, con el mismo lead_ok de siempre", () => {
    expect(GRACIAS_SIN_CONVERSION).toBe("/gracias-financiacion?lead_ok=1");
  });

  it("la página del píxel sigue disparando solo en sus tres rutas", () => {
    expect(pixelManager).toContain('clean === "/gracias"');
    expect(pixelManager).toContain('clean === "/gracias-2"');
    expect(pixelManager).toContain('clean === "/gracias-reclutamiento"');
  });
});

describe("Moratalaz · el navegador no elige el destino", () => {
  const formKp = readFileSync("src/components/FormLeadKp.astro", "utf8");
  // El segundo paso vive en el componente que comparten las dos sedes.
  const paginaFinanciacion =
    readFileSync("src/components/FinanciacionKp.astro", "utf8") +
    readFileSync("src/pages/moratalaz-financiacion.astro", "utf8");

  it("el formulario de KP obedece el redirect del servidor", () => {
    expect(formKp).toContain("window.location.href = body.redirect");
    // Un salto fijo a /gracias-2 dispararía user_lead aunque el lead no califique.
    expect(formKp).not.toMatch(/forms?Pago === "ahora-no"\s*\n?\s*\? "\/gracias-2/);
    expect(formKp).not.toContain('? "/gracias-2?lead_ok=1"');
  });

  it("la página de financiación también", () => {
    expect(paginaFinanciacion).toContain("window.location.href = body.redirect");
    expect(paginaFinanciacion).not.toContain('"/gracias-2?lead_ok=1"');
  });
});

describe("KP · el filtro del paso 2 vale para las dos sedes", () => {
  it("Moratalaz y Av. de Asturias deciden con el criterio económico", () => {
    expect(esPaso2ConCalificacion("kp-dental", "moratalaz", 2)).toBe(true);
    expect(esPaso2ConCalificacion("kp-dental", "av-asturias", 2)).toBe(true);
  });

  it("el primer paso nunca filtra: el lead se guarda y avisa", () => {
    expect(esPaso2ConCalificacion("kp-dental", "moratalaz", 1)).toBe(false);
    expect(esPaso2ConCalificacion("kp-dental", "av-asturias", 1)).toBe(false);
  });

  it("otra clínica o cualquier otro slug no heredan la regla", () => {
    expect(esPaso2ConCalificacion("goi", "av-asturias", 2)).toBe(false);
    expect(esPaso2ConCalificacion("kp-dental", "impl", 2)).toBe(false);
  });
});

describe("KP · el paso 1 devuelve el id en las dos sedes", () => {
  // Sin ese id, el paso 2 no encuentra la fila que dejó el paso 1 y el flujo
  // muere con lead_not_found, que es lo que pasaba en Av. de Asturias.
  it("cualquier sede con financiación devuelve su id en el paso 1", () => {
    expect(sedeKpConFinanciacion("kp-dental", "moratalaz")).toBe(true);
    expect(sedeKpConFinanciacion("kp-dental", "av-asturias")).toBe(true);
  });

  it("otra clínica u otro slug no entran en el flujo de dos pasos", () => {
    expect(sedeKpConFinanciacion("kp-dental", "impl")).toBe(false);
    expect(sedeKpConFinanciacion("goi", "av-asturias")).toBe(false);
  });
});

describe("KP · un solo aviso por lead en el flujo de dos pasos", () => {
  it("el paso 2 completa la fila y NO vuelve a mandar el email", async () => {
    const enviados: string[] = [];
    const fetchFn = (async (url: string | URL | Request) => {
      const u = String(url);
      if (u.includes("brevo")) enviados.push(u);
      return new Response(JSON.stringify({ ok: true }), { status: 201, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;

    const env = {
      BREVO_API_KEY: "x",
      NOTIFY_FROM: "a@b.es",
      CLINIC_NOTIFY_TO: "clinica@b.es",
    } as never;

    const { handleLeadRequest } = await import("../functions/api/lead");
    const { kpDentalAdapter } = await import("../functions/api/adapters/kp-dental");

    const paso2 = {
      clinic: "kp-dental",
      slug: "av-asturias",
      nombre: "Ana",
      telefono: "+34600111222",
      consent: true,
      step: 2,
      forma_pago: "mensualidades",
      nomina: "si",
      cuota_mensual: "150-400",
      lead_id: "kp-0000000000000001",
    };
    await handleLeadRequest(paso2 as never, env, kpDentalAdapter, { fetchFn } as never);
    expect(enviados).toHaveLength(0);
  });
});
