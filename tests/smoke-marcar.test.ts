/**
 * Marcar una opción es pulsar su tarjeta, no su `input`.
 *
 * Las landings visten los `radio`/`checkbox` como tarjetas: el `input` queda
 * oculto (`opacity: 0`, `sr-only`) y el clic lo recibe el `label`. Playwright
 * no pulsa un control así aunque exista, y el smoke se cortaba en el paso 2 de
 * KP con «campo no encontrado» sobre un elemento que estaba en la página.
 *
 * Aquí se prueba el cableado: que se pulse la etiqueta asociada cuando la hay,
 * que sin etiqueta se marque con `check({ force: true })`, y que los campos de
 * texto sigan rellenándose igual. Se prueba con una pestaña de mentira: lo que
 * se mide es qué se pulsa, no el navegador.
 */
import { describe, expect, it } from "vitest";
import { crearArnes } from "../smoke/arnes.mjs";

const FORMULARIO = "#formulario-de-prueba";
const RADIO = `${FORMULARIO} input[name="objetivo"][value="recuperar"]`;
const TEXTO = `${FORMULARIO} input[name="nombre"]`;
const URL_LANDING = "http://localhost:4321/prueba";
const ETIQUETA = '[data-smoke-marca="t"]';

type Lectura = {
  presentes: string[];
  todos: string[];
  declarados: { sel: string; name: string | null; existe: boolean; accion?: string }[];
};

type Pestana = { etiqueta: string | null; clickRompe?: boolean };

/**
 * Pestaña mínima. `etiqueta` es el selector que devolvería el `label` asociado
 * (o `null` si el control no declara ninguno) y todo lo que se pulsa o marca
 * queda anotado en el orden en que ocurre.
 */
function pestanaFalsa({ etiqueta, clickRompe = false }: Pestana) {
  const pulsados: string[] = [];
  const marcados: { sel: string; opciones: unknown }[] = [];
  const rellenados: string[] = [];
  const limpiados: string[] = [];
  const mirados: string[] = [];
  const clics: { x: number; y: number }[] = [];
  const page = {
    on: () => {},
    off: () => {},
    goto: async () => ({ status: () => 200 }),
    url: () => URL_LANDING,
    waitForSelector: async () => null,
    waitForFunction: async () => true,
    waitForTimeout: async () => undefined,
    evaluate: async (fn: unknown, ...args: unknown[]) => {
      const fuente = String(fn);
      if (fuente.includes("labels")) return etiqueta;
      if (fuente.includes("removeAttribute")) {
        limpiados.push(String(args[0]));
        return undefined;
      }
      if (fuente.includes("elementFromPoint")) {
        mirados.push(String(args[0]));
        return { x: 10, y: 20 };
      }
      if (fuente.includes("form.action")) return { accion: URL_LANDING, metodo: "post" };
      if (fuente.includes("scrollIntoView")) return true;
      if (fuente.includes("querySelectorAll")) return lectura;
      if (fuente.includes("__egoSmoke")) return { doc: "doc-prueba", errores: [], excepciones: [] };
      return null;
    },
    fill: async (sel: string) => {
      rellenados.push(sel);
    },
    click: async (sel: string) => {
      if (clickRompe) throw new Error("la tarjeta no recibe el clic");
      pulsados.push(sel);
    },
    mouse: {
      click: async (x: number, y: number) => {
        if (clickRompe) throw new Error("la tarjeta no recibe el clic");
        clics.push({ x, y });
      },
    },
    locator: (sel: string) => ({
      check: async (opciones: unknown) => {
        marcados.push({ sel, opciones });
      },
    }),
  };
  const lectura: Lectura = {
    presentes: ["objetivo", "nombre"],
    todos: ["objetivo", "nombre"],
    declarados: [
      { sel: RADIO, accion: "marcar", existe: true, name: "objetivo" },
      { sel: TEXTO, accion: "escribir", existe: true, name: "nombre" },
    ],
  };
  // La sesión se inyecta: el arnés no abre ningún navegador.
  const lanzar = async () => ({ page, cerrar: async () => {} });
  const arnes = crearArnes({ lanzar, esperaEntreLandingsMs: 0 });
  return { arnes, pulsados, marcados, rellenados, limpiados, mirados, clics };
}

async function rellenar(pestana: Pestana) {
  const falsa = pestanaFalsa(pestana);
  try {
    await falsa.arnes.abrirLanding(URL_LANDING);
    await falsa.arnes.rellenar(FORMULARIO, [
      { sel: RADIO, accion: "marcar" },
      { sel: TEXTO, valor: "Ana" },
    ]);
    return { ...falsa, error: "" };
  } catch (error) {
    return { ...falsa, error: String((error as Error).message ?? error) };
  } finally {
    await falsa.arnes.cerrar();
  }
}

describe("marcar una opción con estilos propios", () => {
  it("pulsa la etiqueta asociada en vez del input oculto", async () => {
    const { error, pulsados, marcados, rellenados, limpiados, mirados, clics } = await rellenar({ etiqueta: ETIQUETA });

    expect(error).toBe("");
    // El punto que se pulsa se busca en la tarjeta, no en el `input`.
    expect(mirados).toEqual([ETIQUETA]);
    expect(clics).toEqual([{ x: 10, y: 20 }]);
    expect(pulsados).not.toContain(RADIO);
    // Con etiqueta no hace falta forzar el control.
    expect(marcados).toEqual([]);
    // El campo de texto se sigue rellenando.
    expect(rellenados).toEqual([TEXTO]);
    // La marca temporal con la que se pulsó la etiqueta no se queda puesta.
    expect(limpiados).toEqual([ETIQUETA]);
  });

  it("sin etiqueta marca el control con check forzado", async () => {
    const { error, pulsados, marcados, rellenados, mirados, clics } = await rellenar({ etiqueta: null });

    expect(error).toBe("");
    expect(pulsados).toEqual([]);
    expect(mirados).toEqual([]);
    expect(clics).toEqual([]);
    expect(marcados).toHaveLength(1);
    expect(marcados[0].sel).toBe(RADIO);
    // `force` es lo que permite marcar un control que no es visible.
    expect(marcados[0].opciones).toMatchObject({ force: true });
    expect(rellenados).toEqual([TEXTO]);
  });

  it("si la tarjeta no se deja pulsar, el rojo nombra el campo declarado", async () => {
    const { error, clics, rellenados, limpiados } = await rellenar({ etiqueta: ETIQUETA, clickRompe: true });

    expect(error).toContain(`campo no encontrado: ${RADIO}`);
    expect(error).toContain("la tarjeta no recibe el clic");
    expect(clics).toEqual([]);
    // Y no se sigue rellenando lo de después.
    expect(rellenados).toEqual([]);
    // La marca temporal se limpia también cuando el clic falla.
    expect(limpiados).toEqual([ETIQUETA]);
  });
});
