/**
 * La puerta de «formulario listo» es DEL FORMULARIO, no de la página.
 *
 * Antes de rellenar y pulsar, el arnés esperaba una sola marca
 * (`<html data-form-bound>`), que enciende cualquier listener de `submit` en
 * documento y captura. En una landing con dos formularios, el listener de uno
 * daba por listo al otro: el rojo real fue «el formulario hizo el envío nativo:
 * la isla no había hidratado… marca de vinculación del formulario: sí», un rojo
 * que se contradecía a sí mismo.
 *
 * Ahora se exigen DOS señales, las dos del formulario concreto:
 *
 * 1. la `astro-island` que lo CONTIENE ya no lleva `[ssr]` (hidrató);
 * 2. el propio `HTMLFormElement` lleva su manejador (`data-bound`).
 *
 * La marca de página se sigue leyendo, pero como DIAGNÓSTICO: explica el rojo y
 * nunca autoriza el clic.
 *
 * Se prueba con la sesión inyectada (las pestañas de mentira que ya usan las
 * pruebas del arnés): lo que se mide es la puerta y el mensaje, no el navegador.
 */
import { describe, expect, it } from "vitest";
import { crearArnes } from "../smoke/arnes.mjs";

const FORMULARIO = "#formulario-de-prueba";
/** El formulario real de Trinidad (`smoke/landings.config.mjs`), que antes declaraba la excepción. */
const FORMULARIO_TRINIDAD = "form[data-tf-lead]:has(#tf-1-nombre)";
const URL_LANDING = "http://localhost:4321/prueba";
const URL_ALTA = "http://localhost:4321/api/lead";

/**
 * El estado del formulario que la pestaña de mentira enseña:
 * - `islaHidratada`: la `astro-island` que lo contiene ya no tiene `[ssr]`;
 * - `manejadorPropio`: el `form` lleva su `data-bound`;
 * - `marcaPagina`: `<html data-form-bound="true">` (la señal mentirosa);
 * - `postea`: si el clic acaba en un POST a /api/lead.
 */
type Mundo = {
  islaHidratada: boolean;
  manejadorPropio: boolean;
  marcaPagina: boolean;
  postea?: boolean;
  /**
   * `false` = el formulario no vive en ninguna `astro-island` (HTML estático
   * con su script propio, el caso de Trinidad). Es la forma que NO tiene isla
   * que esperar: la única señal que le queda es la del formulario.
   */
  islaEnPagina?: boolean;
};

/** Pestaña mínima: la puerta se resuelve con lo que el mundo declara. */
function pestanaFalsa(mundo: Mundo) {
  const oyentes = new Map<string, Set<(valor: unknown) => void>>();
  const on = (tipo: string, fn: (valor: unknown) => void) => {
    if (!oyentes.has(tipo)) oyentes.set(tipo, new Set());
    oyentes.get(tipo)!.add(fn);
  };
  const off = (tipo: string, fn: (valor: unknown) => void) => {
    oyentes.get(tipo)?.delete(fn);
  };
  const emitir = (tipo: string, valor: unknown) => {
    for (const fn of [...(oyentes.get(tipo) ?? [])]) fn(valor);
  };

  // El clic se anota: lo que se mide es si el arnés llegó a pulsar o no.
  const pulsaciones = { boton: 0, raton: 0 };
  const dispararPost = () => {
    if (!mundo.postea) return;
    const peticion = { url: () => URL_ALTA, method: () => "POST", failure: () => null };
    emitir("request", peticion);
    const respuesta = {
      status: () => 200,
      request: () => peticion,
      text: async () => JSON.stringify({ ok: true, lead_id: "ld-vinculacion", redirect: "/gracias?lead_ok=1" }),
    };
    emitir("response", respuesta);
  };

  const page = {
    on,
    off,
    goto: async () => ({ status: () => 200 }),
    url: () => URL_LANDING,
    waitForSelector: async () => null,
    /**
     * Las tres esperas del arnés, distinguidas por la condición que piden:
     * el bloqueo de scroll, la isla del formulario y su manejador propio.
     */
    waitForFunction: async (fn: unknown) => {
      const fuente = String(fn);
      if (fuente.includes("scrollBehavior")) return true;
      if (fuente.includes("astro-island")) {
        if (!mundo.islaHidratada) throw new Error("la isla sigue con [ssr]");
        return true;
      }
      if (fuente.includes("dataset.bound")) {
        if (!mundo.manejadorPropio) throw new Error("el formulario no tiene su manejador");
        return true;
      }
      return true;
    },
    evaluate: async (fn: unknown) => {
      const fuente = String(fn);
      if (fuente.includes("elementFromPoint")) return { x: 10, y: 20 };
      if (fuente.includes("aria-busy")) return { deshabilitado: true, ariaBusy: "true", etiqueta: "Enviando…" };
      if (fuente.includes("form.action")) return { accion: URL_ALTA, metodo: "post" };
      if (fuente.includes("scrollIntoView")) return true;
      if (fuente.includes("alertas")) return { alerta: "", envioNativo: false };
      if (fuente.includes("querySelectorAll")) return 1;
      if (fuente.includes("__egoSmoke")) return { doc: "doc-prueba", errores: [], excepciones: [] };
      // Las señales que el arnés lee para explicar el rojo.
      if (fuente.includes("marcaPagina")) {
        return {
          existe: true,
          esFormulario: true,
          isla: mundo.islaEnPagina === false ? null : { hidratada: mundo.islaHidratada },
          manejadorPropio: mundo.manejadorPropio,
          marcaPagina: mundo.marcaPagina,
        };
      }
      return null;
    },
    waitForTimeout: (ms: number) => new Promise((resolver) => setTimeout(resolver, ms)),
    waitForLoadState: async () => null,
    click: async () => {
      pulsaciones.boton += 1;
      dispararPost();
    },
    fill: async () => null,
    mouse: {
      click: async () => {
        pulsaciones.raton += 1;
        dispararPost();
      },
    },
  };
  // La sesión se inyecta: el arnés no abre ningún navegador.
  return { lanzar: async () => ({ page, cerrar: async () => {} }), pulsaciones };
}

/** Abre la landing falsa, envía y devuelve lo observado (o el mensaje de rojo). */
async function enviarCon(mundo: Mundo, timeoutMs = 30_000, formulario = FORMULARIO) {
  const { lanzar, pulsaciones } = pestanaFalsa(mundo);
  const arnes = crearArnes({ lanzar, esperaEntreLandingsMs: 0, timeoutMs });
  try {
    await arnes.abrirLanding(URL_LANDING);
    await arnes.enviar(formulario);
    return { mensaje: "", peticiones: await arnes.peticiones(), pulsaciones };
  } catch (error) {
    return {
      mensaje: String((error as Error).message ?? error),
      peticiones: await arnes.peticiones().catch(() => []),
      pulsaciones,
    };
  } finally {
    await arnes.cerrar();
  }
}

describe("la puerta de «formulario listo» es del formulario, no de la página", () => {
  it("(a) con la marca de página puesta pero la isla sin hidratar, NO pulsa", async () => {
    const { mensaje, peticiones, pulsaciones } = await enviarCon({
      // La marca mentirosa está puesta: la encendería el listener de otro
      // formulario de la misma landing.
      marcaPagina: true,
      islaHidratada: false,
      manejadorPropio: true,
    });

    expect(pulsaciones.boton).toBe(0);
    expect(pulsaciones.raton).toBe(0);
    expect(peticiones).toHaveLength(0);
    // El rojo nombra la señal que faltó, no la marca que sobraba.
    expect(mensaje).toContain("no hidrató");
    expect(mensaje).toContain("isla sin hidratar");
    expect(mensaje).toContain("astro-island[ssr]");
    // La marca de página se lee, pero como diagnóstico y sin dar el visto bueno.
    expect(mensaje).not.toContain("marca de vinculación del formulario: sí");
  });

  it("(b) con la isla hidratada y el manejador propio, pulsa y el veredicto es verde (sin marca de página)", async () => {
    const { mensaje, peticiones, pulsaciones } = await enviarCon({
      marcaPagina: false,
      islaHidratada: true,
      manejadorPropio: true,
      postea: true,
    });

    // Las dos señales del formulario bastan: la marca de página ya no hace falta.
    expect(mensaje).toBe("");
    expect(pulsaciones.boton + pulsaciones.raton).toBeGreaterThan(0);
    expect(peticiones).toHaveLength(1);
    expect(peticiones[0].status).toBe(200);
  });

  it("(c) sin manejador propio y con la isla sin hidratar: rojo que nombra las dos señales", async () => {
    const { mensaje, peticiones, pulsaciones } = await enviarCon({
      marcaPagina: true,
      islaHidratada: false,
      manejadorPropio: false,
    });

    expect(pulsaciones.boton).toBe(0);
    expect(pulsaciones.raton).toBe(0);
    expect(peticiones).toHaveLength(0);
    expect(mensaje).toContain("isla sin hidratar");
    expect(mensaje).toContain("sin manejador propio");
    // No se queda esperando sin explicación: nombra el tope.
    expect(mensaje).toContain("10 s");
  });

  it("la isla hidratada no basta: sin manejador propio tampoco se pulsa", async () => {
    const { mensaje, pulsaciones } = await enviarCon({
      marcaPagina: true,
      islaHidratada: true,
      manejadorPropio: false,
    });

    expect(pulsaciones.boton).toBe(0);
    expect(pulsaciones.raton).toBe(0);
    expect(mensaje).toContain("no registró su propio manejador de submit");
    expect(mensaje).toContain("sin manejador propio");
    expect(mensaje).not.toContain("marca de vinculación del formulario: sí");
  });

  it("(d) el formulario de Trinidad, sin data-bound, NO se pulsa aunque la marca de página esté puesta", async () => {
    // El formulario real de Trinidad: HTML estático (sin isla) con su propio
    // manejador por formulario. Si sigue sin marcar su señal, el arnés no
    // rellena ni pulsa: ninguna landing tiene ya una excepción que la deje
    // pasar sin `data-bound`.
    const { mensaje, pulsaciones, peticiones } = await enviarCon(
      { marcaPagina: true, islaHidratada: true, manejadorPropio: false, postea: true },
      30_000,
      FORMULARIO_TRINIDAD,
    );

    expect(pulsaciones.boton).toBe(0);
    expect(pulsaciones.raton).toBe(0);
    expect(peticiones).toHaveLength(0);
    expect(mensaje).toContain("no registró su propio manejador de submit");
    expect(mensaje).toContain("sin manejador propio");
  });

  it("(e) un formulario fuera de toda isla pasa con su data-bound: la isla no es la única señal", async () => {
    // Trinidad no monta islas: su formulario es HTML estático que declara su
    // propia señal (`data-bound`). Sin isla, esa señal es la única puerta y
    // tiene que bastar.
    const { mensaje, pulsaciones, peticiones } = await enviarCon(
      { marcaPagina: false, islaHidratada: true, islaEnPagina: false, manejadorPropio: true, postea: true },
      30_000,
      FORMULARIO_TRINIDAD,
    );

    expect(mensaje).toBe("");
    expect(pulsaciones.boton + pulsaciones.raton).toBeGreaterThan(0);
    expect(peticiones).toHaveLength(1);
  });

  it("el formulario de Trinidad, fuera de toda isla y sin data-bound, tampoco se pulsa", async () => {
    const { mensaje, pulsaciones, peticiones } = await enviarCon(
      { marcaPagina: true, islaHidratada: true, islaEnPagina: false, manejadorPropio: false, postea: true },
      30_000,
      FORMULARIO_TRINIDAD,
    );

    expect(pulsaciones.boton).toBe(0);
    expect(pulsaciones.raton).toBe(0);
    expect(peticiones).toHaveLength(0);
    expect(mensaje).toContain("sin manejador propio");
    // Describe la forma real: no hay isla que esperar, sólo el formulario.
    expect(mensaje).toContain("no vive en ninguna astro-island");
  });
});
