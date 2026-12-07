/**
 * El arnés contrasta los campos que la entrada declara con los que el formulario
 * tiene de verdad, antes de rellenar nada.
 *
 * La lógica (qué es un desajuste y cómo se dice) vive en `smoke/plan.mjs` y se
 * prueba allí. Aquí se prueba el cableado: que el arnés enumere los campos del
 * formulario declarado, los compare y FRENE el recorrido con un rojo que nombre
 * el desajuste, en las dos direcciones y con los ignorados declarados.
 *
 * Se prueba con una pestaña de mentira: lo que se mide es la frontera, no el
 * navegador.
 */
import { describe, expect, it } from "vitest";
import { crearArnes } from "../smoke/arnes.mjs";
import { LANDINGS, integradosDeFormulario } from "../smoke/landings.config.mjs";

const FORMULARIO = "#formulario-de-prueba";
const URL_LANDING = "http://localhost:4321/prueba";

type Declarado = { sel: string; name: string | null; existe: boolean; accion?: string };
type Lectura = { presentes: string[]; todos: string[]; declarados: Declarado[] };

/**
 * Pestaña mínima: el documento carga, el formulario está vinculado y `lectura`
 * es lo que devuelve la enumeración de campos. Los rellenos se anotan.
 */
function pestanaFalsa(lectura: Lectura) {
  const rellenados: string[] = [];
  const page = {
    cdp: async () => ({}),
    goto: async () => null,
    url: async () => URL_LANDING,
    waitForSelector: async () => null,
    waitForFunction: async () => true,
    evaluate: async (fn: unknown) => {
      const fuente = String(fn);
      if (fuente.includes("performance.getEntriesByType")) return 200;
      if (fuente.includes("scrollIntoView")) return true;
      if (fuente.includes("querySelectorAll")) return lectura;
      if (fuente.includes("__egoSmoke")) {
        return { doc: "doc-prueba", errores: [], excepciones: [], peticiones: [] };
      }
      return null;
    },
    fill: async (sel: string) => {
      rellenados.push(sel);
      return undefined;
    },
    click: async () => undefined,
    waitForTimeout: async () => undefined,
  };
  const task = { pages: async () => [page], newPage: async () => page, finish: async () => null };
  const arnes = crearArnes({
    taskSpace: async () => task,
    listTaskSpaces: async () => [],
    esperaEntreLandingsMs: 0,
  });
  return { arnes, rellenados };
}

const campoDeclarado = (name: string) => ({
  sel: `${FORMULARIO} input[name="${name}"]`,
  valor: "lo que sea",
});

/** Abre la landing falsa, intenta rellenar y devuelve el error (o ""). */
async function rellenarYLeerError(lectura: Lectura, campos: { sel: string; valor: string }[]) {
  const { arnes, rellenados } = pestanaFalsa(lectura);
  try {
    await arnes.abrirLanding(URL_LANDING);
    await arnes.rellenar(FORMULARIO, campos);
    return { mensaje: "", rellenados };
  } catch (error) {
    return { mensaje: String((error as Error).message ?? error), rellenados };
  } finally {
    await arnes.cerrar();
  }
}

describe("el arnés exige que el formulario sea el declarado", () => {
  it("si los campos coinciden, rellena y sigue", async () => {
    const { mensaje, rellenados } = await rellenarYLeerError(
      {
        presentes: ["nombre", "telefono"],
        todos: ["nombre", "telefono", "hp"],
        declarados: [
          { sel: `${FORMULARIO} input[name="nombre"]`, name: "nombre", existe: true },
          { sel: `${FORMULARIO} input[name="telefono"]`, name: "telefono", existe: true },
        ],
      },
      [campoDeclarado("nombre"), campoDeclarado("telefono")],
    );

    expect(mensaje).toBe("");
    expect(rellenados).toHaveLength(2);
  });

  it("un campo declarado que no existe frena el recorrido y el rojo lo nombra entero", async () => {
    const { mensaje, rellenados } = await rellenarYLeerError(
      {
        presentes: ["nombre"],
        todos: ["nombre", "hp"],
        declarados: [
          { sel: `${FORMULARIO} input[name="nombre"]`, name: "nombre", existe: true },
          { sel: `${FORMULARIO} input[name="telefono"]`, name: "telefono", existe: false },
        ],
      },
      [campoDeclarado("nombre"), campoDeclarado("telefono")],
    );

    expect(mensaje).toContain(`${FORMULARIO} input[name="telefono"]`);
    expect(mensaje).toContain('name "telefono"');
    // No se rellena a ciegas un formulario que no es el declarado.
    expect(rellenados).toEqual([]);
  });

  it("un campo presente que nadie declaró frena el recorrido y dice el name que sobra", async () => {
    const { mensaje } = await rellenarYLeerError(
      {
        presentes: ["nombre", "cupon"],
        todos: ["nombre", "cupon", "hp"],
        declarados: [{ sel: `${FORMULARIO} input[name="nombre"]`, name: "nombre", existe: true }],
      },
      [campoDeclarado("nombre")],
    );

    expect(mensaje).toContain("no es el que el smoke declara");
    expect(mensaje).toContain('"cupon"');
  });

  it("un ignorado declarado en la entrada no frena el recorrido", async () => {
    const landing = LANDINGS.find((candidata) => (candidata.integrados ?? []).length > 0);
    if (!landing) {
      // Mientras ninguna landing ignore campos, lo único que se puede comprobar
      // es que el config no inventa ignorados.
      expect(integradosDeFormulario(FORMULARIO)).toEqual([]);
      return;
    }
    const formulario = landing.formulario;
    const integrado = landing.integrados[0].name;
    const nombre = `${formulario} input[name="nombre"]`;
    const { mensaje } = await rellenarYLeerError(
      {
        presentes: ["nombre", integrado],
        todos: ["nombre", integrado],
        declarados: [{ sel: nombre, name: "nombre", existe: true }],
      },
      [{ sel: nombre, valor: "x" }],
    );

    expect(mensaje).toBe("");
  });
});
