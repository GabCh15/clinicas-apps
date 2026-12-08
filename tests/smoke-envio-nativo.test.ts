/**
 * El rojo del arnés nombra la frontera real: la isla del formulario sin
 * hidratar, el formulario sin manejador propio, el envío nativo por acción y el
 * clic que no llega al botón.
 *
 * Motivo: el smoke falló varias veces con «no salió ninguna petición a
 * /api/lead» cuando el formulario había hecho su envío nativo (la URL final era
 * su `action`) o cuando la página ya había navegado y el POST vivía en el
 * documento anterior. Esperar por tiempo no distinguía esos casos. Y la marca
 * que se esperaba antes (`<html data-form-bound>`) era de PÁGINA: el listener de
 * otro formulario de la misma landing la encendía, así que el rojo decía «marca
 * de vinculación: sí» sobre un formulario que nunca se vinculó.
 *
 * Se prueba con pestañas de mentira: lo que se mide es el diagnóstico, no el
 * navegador real.
 */
import { describe, expect, it } from "vitest";
import { crearArnes } from "../smoke/arnes.mjs";
import { explicarFalloDeDestino } from "../smoke/plan.mjs";

const ACCION = "http://localhost:4321/api/lead";
const FORMULARIO = "#formulario-de-prueba";

/**
 * Pestaña mínima. `vinculado` decide si el formulario lleva su propio manejador
 * (`data-bound`); `navegaA` decide si el clic acaba en una URL; `posts` son las
 * altas del documento actual. La isla hidrata siempre: esta prueba mide el
 * diagnóstico del envío, no la puerta (esa vive en `smoke-vinculacion.test.ts`).
 */
function pestanaFalsa({
  vinculado = true,
  navegaA = null,
  posts = [],
}: { vinculado?: boolean; navegaA?: string | null; posts?: object[] } = {}) {
  let url = "http://localhost:4321/prueba";
  const oyentes = new Map<string, Set<(valor: unknown) => void>>();
  const on = (tipo: string, fn: (valor: unknown) => void) => {
    if (!oyentes.has(tipo)) oyentes.set(tipo, new Set());
    oyentes.get(tipo)!.add(fn);
  };
  const off = (tipo: string, fn: (valor: unknown) => void) => {
    oyentes.get(tipo)?.delete(fn);
  };
  // El POST se emite por la red de mentira: es lo que el arnés observa.
  const disparar = () => {
    for (const post of posts as { status?: number; cuerpo?: unknown }[]) {
      const peticion = { url: () => ACCION, method: () => "POST", failure: () => null };
      for (const fn of [...(oyentes.get("request") ?? [])]) fn(peticion);
      const respuesta = { status: () => post.status ?? 200, request: () => peticion, text: async () => JSON.stringify(post.cuerpo ?? {}) };
      for (const fn of [...(oyentes.get("response") ?? [])]) fn(respuesta);
    }
  };
  const page = {
    on,
    off,
    goto: async () => ({ status: () => 200 }),
    url: () => url,
    waitForFunction: async (fn: unknown) => {
      const fuente = String(fn);
      if (fuente.includes("dataset.bound") && !vinculado) throw new Error("marca ausente");
      return true;
    },
    waitForSelector: async () => null,
    evaluate: async (fn: unknown) => {
      const fuente = String(fn);
      if (fuente.includes("elementFromPoint")) return { x: 10, y: 20 };
      if (fuente.includes("aria-busy")) return { deshabilitado: true, ariaBusy: "true", etiqueta: "Enviando…" };
      if (fuente.includes("form.action")) return { accion: ACCION, metodo: "post" };
      if (fuente.includes("scrollIntoView")) return true;
      if (fuente.includes("alertas")) return { alerta: "", envioNativo: false };
      if (fuente.includes("marcaPagina")) {
        return {
          existe: true,
          esFormulario: true,
          isla: { hidratada: true },
          manejadorPropio: vinculado,
          marcaPagina: false,
        };
      }
      if (fuente.includes("__egoSmoke")) return { doc: "doc-prueba", errores: [], excepciones: [] };
      return null;
    },
    waitForTimeout: (ms: number) => new Promise((resolver) => setTimeout(resolver, ms)),
    waitForLoadState: async () => null,
    click: async () => {
      if (navegaA) url = navegaA;
      disparar();
    },
    fill: async () => null,
    mouse: {
      click: async () => {
        if (navegaA) url = navegaA;
        disparar();
      },
    },
  };
  // La sesión se inyecta: el arnés no abre ningún navegador.
  return async () => ({ page, cerrar: async () => {} });
}

async function mensajeDeEnvio(
  opciones: { vinculado?: boolean; navegaA?: string | null; posts?: object[] },
  timeoutMs = 30_000,
) {
  const arnes = crearArnes({ lanzar: pestanaFalsa(opciones), esperaEntreLandingsMs: 0, timeoutMs });
  await arnes.abrirLanding("http://localhost:4321/prueba");
  try {
    await arnes.enviar(FORMULARIO);
    return "";
  } catch (error) {
    return String((error as Error).message ?? error);
  } finally {
    await arnes.cerrar();
  }
}

describe("frontera de vinculación y diagnóstico del envío", () => {
  it("una página que acaba en la acción del formulario sin POST se nombra como envío nativo", async () => {
    const mensaje = await mensajeDeEnvio({ navegaA: ACCION }, 150);
    expect(mensaje).toContain("envío nativo");
    expect(mensaje).toContain("el manejador no cortó el submit");
    expect(mensaje).toContain(ACCION);
  });

  it("sin POST ni navegación dice que el clic no llegó al botón, sin dar la vinculación por buena", async () => {
    const mensaje = await mensajeDeEnvio({}, 150);
    expect(mensaje).toContain("no hubo POST ni navegación");
    expect(mensaje).toContain("el clic no llegó al botón");
    // Las dos señales se nombran como estado, y se dice que el rojo es de otra cosa.
    expect(mensaje).toContain("manejador propio del formulario (data-bound): sí");
    expect(mensaje).toContain("el rojo no es de vinculación");
    expect(mensaje).not.toContain("marca de vinculación del formulario: sí");
  });

  it("si el formulario nunca registra su propio manejador, lo dice con su tope", async () => {
    const mensaje = await mensajeDeEnvio({ vinculado: false });
    expect(mensaje).toContain("no registró su propio manejador de submit");
    expect(mensaje).toContain("sin manejador propio");
    expect(mensaje).toContain("10 s");
  });

  it("compara la acción normalizando absoluta/relativa, barra final y query", () => {
    const texto = explicarFalloDeDestino({
      espera: "/gracias?lead_ok=1",
      urlFinal: "http://localhost:4321/api/lead/?x=1",
      peticiones: [],
      accionFormulario: "/api/lead",
    });
    expect(texto).toContain("envío nativo");
    expect(texto).toContain("acción guardada del formulario: /api/lead");
  });

  it("con un POST que redirigió a otra ruta, la evidencia nombra el redirect y el POST", () => {
    const texto = explicarFalloDeDestino({
      espera: "/gracias?lead_ok=1",
      urlFinal: "http://localhost:4321/gracias",
      urlInicial: "http://localhost:4321/impl",
      peticiones: [
        {
          url: "/api/lead",
          metodo: "POST",
          status: 200,
          cuerpo: { ok: true, redirect: "/gracias" },
        },
      ],
      accionFormulario: ACCION,
      estadoFormulario: "isla del formulario hidratada; manejador propio del formulario (data-bound): sí",
      faltan: [],
      errores: ["Error de prueba"],
    });
    expect(texto).toContain("el servidor pidió navegar a /gracias");
    expect(texto).toContain("acción guardada del formulario");
    expect(texto).toContain("el rojo no es de vinculación");
    expect(texto).toContain("Error de prueba");
  });

  it("con una señal ausente, la evidencia nombra cuál faltó", () => {
    const texto = explicarFalloDeDestino({
      espera: "/gracias?lead_ok=1",
      urlFinal: "http://localhost:4321/prueba",
      peticiones: [],
      estadoFormulario: "isla del formulario SIN hidratar (astro-island[ssr])",
      faltan: ["isla sin hidratar (astro-island[ssr])"],
    });
    expect(texto).toContain("señal que faltó: isla sin hidratar");
    expect(texto).not.toContain("el rojo no es de vinculación");
  });
});
