/**
 * El POST se observa, no se infiere (S2).
 *
 * Antes el smoke deducía el alta de la URL final y del píxel, así que «no salió
 * ninguna petición a /api/lead» podía significar tres cosas distintas: que el
 * clic no llegó al botón, que la isla no había hidratado (envío nativo), o que
 * el POST salió y el servidor contestó con un error. Tres diagnósticos falsos
 * en una noche salieron de ahí.
 *
 * Ahora el arnés espera la respuesta de la red y lee su estado y su cuerpo. Lo
 * que se prueba aquí es eso: el 200 con `lead_id`, el 502 con su cuerpo, la
 * petición que no obtuvo respuesta y el caso en que de verdad no hubo POST.
 *
 * Se prueba con pestañas de mentira (los eventos de red se emiten a mano): lo
 * que se mide es el cableado y el mensaje, no el navegador.
 */
import { describe, expect, it } from "vitest";
import { crearArnes } from "../smoke/arnes.mjs";
import { describirAlta, evaluarLanding, explicarFalloDeDestino } from "../smoke/plan.mjs";
import { landingPorClave } from "../smoke/landings.config.mjs";

const FORMULARIO = "#formulario-de-prueba";
const URL_LANDING = "http://localhost:4321/prueba";
const URL_ALTA = "http://localhost:4321/api/lead";

/** Lo que el servidor contesta al POST: un estado con cuerpo, un fallo de red, o nada. */
type Guion = { status: number; cuerpo?: unknown } | { fallo: string } | null;

/**
 * Pestaña mínima con red de mentira: al pulsar se emite la petición y, según el
 * guion, su respuesta o su fallo. `page.on/off` es lo que el arnés usa para
 * observar el POST.
 */
function pestanaFalsa(guion: Guion) {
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

  const peticion = {
    url: () => URL_ALTA,
    method: () => "POST",
    failure: () => ({ errorText: guion && "fallo" in guion ? guion.fallo : "net::ERR_FAILED" }),
  };
  const respuesta = {
    status: () => (guion && "status" in guion ? guion.status : 0),
    request: () => peticion,
    text: async () => JSON.stringify(guion && "cuerpo" in guion ? (guion.cuerpo ?? {}) : {}),
  };

  const disparar = () => {
    if (!guion) return;
    emitir("request", peticion);
    if ("fallo" in guion) emitir("requestfailed", peticion);
    else emitir("response", respuesta);
  };

  const page = {
    on,
    off,
    goto: async () => ({ status: () => 200 }),
    url: () => URL_LANDING,
    waitForSelector: async () => null,
    waitForFunction: async () => true,
    waitForTimeout: (ms: number) => new Promise((resolver) => setTimeout(resolver, ms)),
    waitForLoadState: async () => null,
    evaluate: async (fn: unknown) => {
      const fuente = String(fn);
      // Un punto del botón tapado: el arnés delega en `page.click`.
      if (fuente.includes("elementFromPoint")) return null;
      if (fuente.includes("aria-busy")) return { deshabilitado: true, ariaBusy: "true", etiqueta: "Enviando…" };
      if (fuente.includes("form.action")) return { accion: URL_ALTA, metodo: "post" };
      if (fuente.includes("scrollIntoView")) return true;
      if (fuente.includes("__egoSmoke")) return { doc: "doc-prueba", errores: [], excepciones: [] };
      if (fuente.includes("alertas")) return { alerta: "", envioNativo: false };
      return null;
    },
    click: async () => {
      disparar();
    },
    fill: async () => null,
    mouse: {
      click: async () => {
        disparar();
      },
    },
  };
  const navegador = {
    abrirSesion: async () => ({ page, cerrar: async () => {} }),
    cerrar: async () => {},
  };
  return navegador;
}

/** Abre la landing, envía y devuelve lo observado (o el mensaje de rojo). */
async function enviarCon(guion: Guion, opciones: { timeoutMs?: number } = {}) {
  const arnes = crearArnes({
    navegador: pestanaFalsa(guion),
    esperaEntreLandingsMs: 0,
    timeoutMs: opciones.timeoutMs ?? 30_000,
  });
  try {
    await arnes.abrirLanding(URL_LANDING);
    await arnes.enviar(FORMULARIO);
    return { mensaje: "", peticiones: await arnes.peticiones() };
  } catch (error) {
    return { mensaje: String((error as Error).message ?? error), peticiones: await arnes.peticiones() };
  } finally {
    await arnes.cerrar();
  }
}

describe("la respuesta del POST se lee, no se infiere", () => {
  it("un 200 con lead_id deja el alta identificada por su id", async () => {
    const { mensaje, peticiones } = await enviarCon({
      status: 200,
      cuerpo: { ok: true, redirect: "/gracias?lead_ok=1", lead_id: "ld-9" },
    });
    expect(mensaje).toBe("");
    expect(peticiones).toHaveLength(1);
    expect(peticiones[0].status).toBe(200);
    expect(peticiones[0].cuerpo).toEqual({ ok: true, redirect: "/gracias?lead_ok=1", lead_id: "ld-9" });
    // Un alta correcta no es una causa de rojo.
    expect(describirAlta(peticiones[0])).toBe("");
  });

  it("un 502 llega con su cuerpo hasta el veredicto, no como un «no salió ninguna petición»", async () => {
    const { mensaje, peticiones } = await enviarCon({
      status: 502,
      cuerpo: { ok: false, error: "sheets_append_failed:429:RESOURCE_EXHAUSTED" },
    });
    // El envío salió: el rojo lo pone el veredicto, con la respuesta delante.
    expect(mensaje).toBe("");
    expect(peticiones).toHaveLength(1);
    expect(peticiones[0].status).toBe(502);

    const descripcion = describirAlta(peticiones[0]);
    expect(descripcion).toContain("respondió 502");
    expect(descripcion).toContain("sheets_append_failed:429:RESOURCE_EXHAUSTED");

    const evaluacion = evaluarLanding(
      landingPorClave("kp-moratalaz"),
      {
        status: 200,
        urlFinal: URL_LANDING,
        errores: [],
        excepciones: [],
        peticiones: peticiones as object[],
        pixelEventos: [],
        error: null,
      },
      { hoja: { estado: "ausente" } },
    );
    const causas = evaluacion.causas.join(" ");
    expect(causas).toContain("respondió 502");
    expect(causas).toContain("sheets_append_failed:429");
  });

  it("una petición sin respuesta se nombra con el fallo de la red", async () => {
    const { mensaje } = await enviarCon({ fallo: "net::ERR_CONNECTION_REFUSED" }, { timeoutMs: 400 });
    expect(mensaje).toContain("no obtuvo respuesta del servidor");
    expect(mensaje).toContain("net::ERR_CONNECTION_REFUSED");
    // La diferencia importa: la petición existió.
    expect(mensaje).not.toContain("no salió ninguna petición");
  });

  it("sin ninguna petición lo dice, y no lo confunde con una petición fallida", async () => {
    const { mensaje } = await enviarCon(null, { timeoutMs: 400 });
    expect(mensaje).toContain("no salió ninguna petición a /api/lead");
    expect(mensaje).not.toContain("no obtuvo respuesta");
  });

  it("el rojo de un destino que no llega lleva estado, cuerpo y lead_id cuando los hay", () => {
    const conError = explicarFalloDeDestino({
      espera: "/gracias?lead_ok=1",
      urlFinal: URL_LANDING,
      urlInicial: URL_LANDING,
      peticiones: [{ url: URL_ALTA, metodo: "POST", status: 502, cuerpo: { ok: false, error: "sheets_unavailable" } }],
    });
    expect(conError).toContain("respondió 502");
    expect(conError).toContain("sheets_unavailable");

    const conId = explicarFalloDeDestino({
      espera: "/gracias?lead_ok=1",
      urlFinal: URL_LANDING,
      urlInicial: URL_LANDING,
      peticiones: [{ url: URL_ALTA, metodo: "POST", status: 200, cuerpo: { ok: true, lead_id: "ld-7" } }],
    });
    expect(conId).toContain("lead_id ld-7");
  });
});
