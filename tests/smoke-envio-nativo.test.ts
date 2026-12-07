/**
 * El rojo de un envío nativo se nombra como lo que es.
 *
 * Motivo: el smoke falló varias veces con «no salió ninguna petición a
 * /api/lead» cuando el formulario había hecho su envío nativo (el navegador
 * siguió `action="/api/lead"` sin manejador). La URL final era la acción del
 * formulario, pero el diagnóstico sólo sabía buscar los campos en la query:
 * con un POST nativo no hay query y el rojo acababa siendo genérico.
 *
 * Se prueba con una pestaña de mentira que navega a la acción sin POST, que es
 * exactamente lo que hace el navegador cuando el formulario no estaba listo.
 */
import { describe, expect, it } from "vitest";
import { crearArnes } from "../smoke/arnes.mjs";
import { explicarFalloDeDestino } from "../smoke/plan.mjs";

const ACCION = "http://localhost:4321/api/lead";
const FORMULARIO = "#formulario-de-prueba";

/** Evidencia de la página después de que el formulario se haya ido a su acción. */
function evidenciaNativa() {
  return { alerta: "", envioNativo: false, peticiones: [], url: ACCION };
}

/** Pestaña mínima que simula el envío nativo: pulsa y la URL pasa a ser la acción. */
function pestanaQueEnviaNativo() {
  const page = {
    cdp: async () => ({}),
    goto: async () => null,
    url: async () => ACCION,
    waitForFunction: async (fn: unknown) => {
      const fuente = String(fn);
      // La espera de /api/lead del arnés: el envío nativo nunca abre un POST.
      if (fuente.includes("peticiones.length")) throw new Error("tiempo agotado");
      return true;
    },
    waitForSelector: async () => null,
    evaluate: async (fn: unknown) => {
      const fuente = String(fn);
      if (fuente.includes("performance.getEntriesByType")) return 200;
      if (fuente.includes("scrollIntoView")) return true;
      if (fuente.includes("form.action")) return { accion: ACCION, metodo: "post" };
      if (fuente.includes("alertas")) return evidenciaNativa();
      if (fuente.includes("__egoSmoke")) {
        return { doc: "doc-nativo", errores: [], excepciones: [], peticiones: [] };
      }
      return null;
    },
    waitForTimeout: (ms: number) => new Promise((resolver) => setTimeout(resolver, ms)),
    waitForLoadState: async () => null,
    click: async () => null,
    fill: async () => null,
    mouse: { click: async () => null },
  };
  const task = {
    pages: async () => [page],
    newPage: async () => page,
    finish: async () => null,
  };
  const taskSpace = async () => task;
  return { taskSpace, listTaskSpaces: async () => [] };
}

describe("diagnóstico del envío nativo", () => {
  it("una página que acaba en la acción del formulario sin POST se nombra como envío nativo", async () => {
    const { taskSpace, listTaskSpaces } = pestanaQueEnviaNativo();
    const arnes = crearArnes({ taskSpace, listTaskSpaces, esperaEntreLandingsMs: 0 });
    await arnes.abrirLanding("http://localhost:4321/prueba");
    let mensaje = "";
    try {
      await arnes.enviar(FORMULARIO);
    } catch (error) {
      mensaje = String((error as Error).message ?? error);
    } finally {
      await arnes.cerrar();
    }
    expect(mensaje).toContain("envío nativo");
    expect(mensaje).toContain("la isla no había hidratado");
    expect(mensaje).toContain(ACCION);
  });

  it("sin POST ni acción conocida se sigue diciendo que no salió ninguna petición", () => {
    const texto = explicarFalloDeDestino({
      espera: "/gracias?lead_ok=1",
      urlFinal: "http://localhost:4321/prueba",
      peticiones: [],
    });
    expect(texto).toContain("no salió ninguna petición a /api/lead");
    expect(texto).not.toContain("envío nativo");
  });

  it("con la URL final igual a la acción del formulario se nombra el envío nativo", () => {
    const texto = explicarFalloDeDestino({
      espera: "/gracias?lead_ok=1",
      urlFinal: ACCION,
      peticiones: [],
      accionFormulario: ACCION,
    });
    expect(texto).toContain("envío nativo");
    expect(texto).toContain("la isla no había hidratado");
    expect(texto).toContain(ACCION);
  });
});
