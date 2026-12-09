/**
 * Arnés de smoke sobre Playwright.
 *
 * El navegador se PIDE, no se abre aquí: `crearArnes({ lanzar })` recibe el
 * lanzador de la sesión (por defecto, Playwright). Así las pruebas del arnés
 * inyectan una sesión falsa y no arrancan ningún Chromium; sólo el recorrido
 * real (`run.mjs`/`build.mjs`) abre navegador.
 *
 * Un solo navegador y UNA sola pestaña a la vez: por cada landing se abre una
 * sesión nueva (`browser.newContext()`), se recorre y se cierra. La sesión
 * nueva es lo que antes se conseguía con CDP: el `sessionStorage` del origen
 * arranca vacío, así que `PixelManager` vuelve a disparar el lead en la segunda
 * sede de la misma clínica (sin esto, la segunda landing nunca convertía).
 *
 * Qué mide:
 * - el código HTTP del documento (la respuesta del `goto`),
 * - los errores de consola y las excepciones de página, desde el primer script
 *   del documento (`FUENTE_INICIAL`, instalado antes de que corra la página),
 * - cada POST a /api/lead SE OBSERVA EN LA RED, no se infiere: Playwright ve la
 *   petición, su respuesta, su estado y su cuerpo. Antes se deducía de la URL
 *   final y del píxel, y «no salió ninguna petición» podía significar tres cosas
 *   distintas (no hubo clic, la isla no había hidratado, o el POST salió y el
 *   servidor contestó con un error).
 * - el estado del botón mientras la petición está en vuelo: la respuesta se
 *   RETIENE en la página (no se falsea) para poder observar el botón
 *   deshabilitado y comprobar que un segundo clic no abre otro POST.
 *
 * Lo que NO hace: forzar una respuesta (un 500, por ejemplo). El smoke mira lo
 * que el producto hace, no lo que haría con un servidor de mentira.
 *
 * Asistentes multipaso: `avanzar()` cambia de paso (pulsa el botón declarado y
 * espera visible el selector del paso siguiente) y `enviar()` acepta el botón
 * de envío declarado cuando no es un `[type="submit"]` del propio formulario.
 *
 * Antes de pulsar, `enviar()` exige que el botón de envío esté VISIBLE: en los
 * asistentes el control lo enseña el propio manejador ya hidratado, así que su
 * visibilidad es la señal real de que el formulario está listo (pulsar antes
 * sería un envío nativo del navegador). Además, `prepararFormulario()` exige DOS
 * señales DEL FORMULARIO, no de la página: su `astro-island` ya hidratada (sin
 * `[ssr]`) y su propio manejador de submit (`data-bound`). La marca
 * `<html data-form-bound>` es sólo diagnóstico: la enciende el listener de
 * cualquier formulario de la landing, así que se satisfacía por accidente y daba
 * por listo un formulario que no lo estaba. Y si el destino declarado no llega, el
 * rojo nombra la causa —la respuesta REAL de /api/lead, el mensaje que enseña el
 * formulario o un envío nativo— en vez de dejar sólo la URL final.
 */
import { chromium } from "playwright";
import { coincideAccion, coincideEspera, compruebaCampos, esEnvioNativo, explicarFalloDeDestino } from "./plan.mjs";
import { camposDeLaEntrada, integradosDeFormulario } from "./landings.config.mjs";
import { esClicWhatsAppDeRed } from "./whatsapp.mjs";

/**
 * Ritmo por defecto entre landing y landing, en milisegundos. No es un
 * reintento: cada alta cuesta varias llamadas a Google Sheets y la ráfaga de
 * landings seguidas chocaba con el límite por minuto (`429`). Se ajusta con
 * `--espera=<ms>` en `npm run smoke` (0 = sin ritmo).
 *
 * Estaba en 1.200 ms y hubo que subirlo cuando el servidor perdía la primera
 * escritura tras una ráfaga; con el reintento del 429 en el cliente de Sheets
 * (400/800/1600 ms) ese fallo ya no cuesta un alta, así que se queda en 2.000:
 * la mitad de tiempo sin volver a la ráfaga original.
 */
export const ESPERA_ENTRE_LANDINGS_MS = 2_000;

/**
 * Tope para que el formulario enseñe sus DOS señales de listo una vez a la
 * vista: su isla hidratada y su propio manejador de submit. Es un tope común a
 * las dos esperas (no una por espera), así que el paso nunca dura más que esto.
 * No es un reintento: si una señal no llega, el rojo la nombra.
 */
export const TOPE_VINCULACION_MS = 10_000;

/**
 * La isla que CONTIENE el formulario ya hidrató.
 *
 * Astro deja `ssr` en el `astro-island` mientras es HTML del servidor y lo
 * quita al hidratar: misma lección que el falso rojo de `goi-navidad`
 * (commit f0e4fee). La diferencia es el alcance: se mira SÓLO la isla de ESTE
 * formulario, no todas las de la página, porque una isla decorativa —o la de
 * otro formulario— no dice nada sobre éste.
 */
export function islaDelFormularioHidratada(selector) {
  const elemento = document.querySelector(selector);
  if (!elemento) return false;
  const isla = elemento.closest("astro-island");
  return !isla || !isla.hasAttribute("ssr");
}

/**
 * El formulario tiene SU propio manejador, no el de la página.
 *
 * La marca la deja `FUENTE_INICIAL` al ver un listener de `submit` registrado
 * SOBRE el propio `HTMLFormElement` (o el propio componente, que la escribe)
 * y vale `"1"` o `"true"` según el componente que la escriba.
 *
 * Cuando el selector apunta a un paso (`fieldset`) y no al formulario, no hay
 * marca que leer del formulario: esa parte del paso se conforma con la isla.
 */
export function formularioConManejadorPropio(selector) {
  const elemento = document.querySelector(selector);
  if (!elemento) return false;
  if (!(elemento instanceof HTMLFormElement)) return true;
  const marca = elemento.dataset.bound;
  return marca === "true" || marca === "1" || elemento.dataset.sanchezBound === "1";
}

/**
 * Qué señal falta, dicho con el nombre de la señal. Vacío = no falta ninguna
 * (entonces el rojo es de otra cosa y el mensaje no debe culpar a la
 * vinculación).
 */
function señalesQueFaltan(senales) {
  const faltan = [];
  if (!senales) return faltan;
  if (senales.isla && !senales.isla.hidratada) faltan.push("isla sin hidratar (astro-island[ssr])");
  if (senales.manejadorPropio === false) faltan.push("sin manejador propio del formulario (data-bound)");
  return faltan;
}

/**
 * Las señales observadas del formulario, en una línea, para el rojo. La marca
 * de página se sigue leyendo, pero SIEMPRE se nombra como diagnóstico: es la
 * señal que mentía (la satisface el listener de otra isla).
 */
function describirSenales(senales) {
  if (!senales) return "no se pudo leer el estado del formulario";
  const partes = [];
  partes.push(
    senales.isla
      ? `isla del formulario ${senales.isla.hidratada ? "hidratada" : "SIN hidratar (astro-island[ssr])"}`
      : "el formulario no vive en ninguna astro-island",
  );
  if (senales.manejadorPropio === null) {
    partes.push("manejador propio: no se puede leer (el selector no apunta al formulario)");
  } else {
    partes.push(`manejador propio del formulario (data-bound): ${senales.manejadorPropio ? "sí" : "NO"}`);
  }
  // Diagnóstico, no puerta: se nombra para explicar el rojo, nunca para dar el
  // formulario por listo.
  partes.push(`marca de página (sólo diagnóstico, no es señal del formulario): ${senales.marcaPagina ? "sí" : "no"}`);
  return partes.join("; ");
}

/** El endpoint de altas: lo único que cuenta como POST en el veredicto. */
const PATRON_ALTA = /\/api\/lead(?:\?|$)/;

/** La espera configurada en el entorno del proceso, con el valor por defecto si no hay o no vale. */
function esperaDelEntorno() {
  const crudo = process.env.SMOKE_ESPERA_ENTRE_LANDINGS_MS;
  if (crudo === undefined || String(crudo).trim() === "") return ESPERA_ENTRE_LANDINGS_MS;
  const ms = Number(crudo);
  return Number.isFinite(ms) && ms >= 0 ? ms : ESPERA_ENTRE_LANDINGS_MS;
}

/**
 * Se instala en CADA documento nuevo, antes de los scripts de la página.
 *
 * Deja `window.__egoSmoke` con los errores, las excepciones y la puerta que
 * retiene la respuesta del alta (para poder mirar el botón en vuelo). El
 * registro de peticiones que lleva dentro ya NO decide el veredicto: el POST se
 * observa en la red con Playwright (`arnes.mjs`). Se conserva porque es la
 * evidencia de la propia página y la puerta de la retención vive ahí.
 */
export const FUENTE_INICIAL = `(() => {
  if (window.__egoSmokeInstalado) return;
  window.__egoSmokeInstalado = true;
  const nuevoDoc = () => {
    try { return crypto.randomUUID(); } catch (e) { return String(Date.now()) + "-" + String(Math.random()); }
  };
  const estado = {
    doc: nuevoDoc(),
    errores: [],
    excepciones: [],
    peticiones: [],
    retencion: { activa: false, usada: false, soltar: null }
  };
  window.__egoSmoke = estado;

  const describir = (valor) => {
    if (valor instanceof Error) return valor.name + ": " + valor.message;
    if (typeof valor === "string") return valor;
    try { return JSON.stringify(valor); } catch (e) { return String(valor); }
  };

  const errorOriginal = console.error.bind(console);
  console.error = function (...args) {
    estado.errores.push(args.map(describir).join(" "));
    return errorOriginal(...args);
  };

  window.addEventListener("error", (evento) => {
    const donde = evento.filename ? " en " + evento.filename + ":" + evento.lineno : "";
    estado.excepciones.push((evento.message || "error de página") + donde);
  });
  window.addEventListener("unhandledrejection", (evento) => {
    const motivo = evento.reason;
    const texto = motivo && motivo.message ? motivo.name + ": " + motivo.message : describir(motivo);
    estado.excepciones.push("promesa rechazada sin capturar: " + texto);
  });

  // Frontera de vinculación: el formulario queda marcado cuando su JavaScript
  // engancha SU manejador de submit (data-bound sobre el propio
  // HTMLFormElement). Esa es la ÚNICA señal de manejador que el arnés usa como
  // puerta, porque es del formulario y no de la página.
  //
  // <html data-form-bound> es DIAGNÓSTICO. Cualquier listener de documento en
  // captura la enciende, así que en una landing con dos formularios el listener
  // de uno daba por listo al otro: así salió el rojo «la isla no había
  // hidratado… marca de vinculación: sí». Se sigue leyendo para explicar el
  // rojo, nunca para autorizar el clic.
  //
  // Un listener con la bandera __waTracking tampoco cuenta: es el de
  // WhatsAppTracking.astro (un tracking de clics que también escucha el envío
  // automático), no el del formulario.
  const addOriginal = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (tipo, listener, opciones) {
    const resultado = addOriginal.call(this, tipo, listener, opciones);
    if (tipo === "submit" && listener) {
      try {
        if (this instanceof HTMLFormElement) {
          this.dataset.bound = "true";
        } else if (this === document && (opciones === true || (opciones && opciones.capture)) && !listener.__waTracking) {
          document.documentElement.dataset.formBound = "true";
        }
      } catch (e) {
        // La marca de página es diagnóstico: si no se puede escribir, el arnés lo dirá.
      }
    }
    return resultado;
  };

  const fetchOriginal = window.fetch.bind(window);
  window.fetch = async function (entrada, opciones) {
    const url = typeof entrada === "string" ? entrada : (entrada && entrada.url) || "";
    const metodo = String((opciones && opciones.method) || (entrada && entrada.method) || "GET").toUpperCase();
    const esAlta = metodo === "POST" && /\\/api\\/lead(\\?|$)/.test(url);
    const registro = esAlta ? { url, metodo, status: 0, cuerpo: null, inicio: Date.now(), fin: null } : null;
    if (registro) estado.peticiones.push(registro);
    const retencion = estado.retencion;
    let puerta = null;
    if (registro && retencion && retencion.activa && !retencion.usada) {
      retencion.usada = true;
      puerta = new Promise((resolver) => { retencion.soltar = resolver; });
    }
    const respuesta = await fetchOriginal(entrada, opciones);
    if (registro) {
      registro.status = respuesta.status;
      try {
        respuesta.clone().text().then((texto) => {
          try { registro.cuerpo = JSON.parse(texto); } catch (e) { registro.cuerpo = texto; }
          registro.fin = Date.now();
        }).catch(() => { registro.fin = Date.now(); });
      } catch (e) { registro.fin = Date.now(); }
    }
    if (puerta) await puerta;
    return respuesta;
  };
})();`;

function textoDe(error) {
  if (!error) return "error desconocido";
  if (typeof error === "string") return error;
  return error.message ? String(error.message) : String(error);
}

/** El cuerpo de una respuesta, tal cual se puede leer (JSON si lo es). */
function parsearCuerpo(texto) {
  try {
    return JSON.parse(texto);
  } catch {
    return texto;
  }
}

/** ¿Esta petición de red es el alta? (método y ruta, antes de mirar la respuesta) */
function esAltaDeRed(peticion) {
  if (!peticion) return false;
  if (String(peticion.method?.() ?? "").toUpperCase() !== "POST") return false;
  return PATRON_ALTA.test(String(peticion.url?.() ?? ""));
}

/**
 * El lanzador de verdad: un Chromium, una sesión (contexto + pestaña) por
 * landing. Playwright falla al abrir si no está el navegador instalado; el
 * mensaje dice cómo instalarlo en vez de dejar un error de canal.
 *
 * No se lanza nada al construir el arnés: el navegador se abre en la primera
 * `lanzar()`, y sólo en el camino real (`run.mjs`/`build.mjs`).
 */
function lanzadorPlaywright() {
  let navegador = null;
  return {
    async lanzar() {
      if (!navegador) {
        try {
          navegador = await chromium.launch({ headless: true });
        } catch (error) {
          throw new Error(
            `no se pudo abrir Chromium de Playwright (${textoDe(error)}). Instálalo con: npx playwright install chromium`,
          );
        }
      }
      const contexto = await navegador.newContext();
      const page = await contexto.newPage();
      await page.addInitScript({ content: FUENTE_INICIAL });
      return {
        page,
        cerrar: async () => {
          await contexto.close().catch(() => {});
        },
      };
    },
    async cerrar() {
      if (navegador) await navegador.close().catch(() => {});
      navegador = null;
    },
  };
}

/**
 * Crea el arnés. La sesión se PIDE, no se abre aquí: `lanzar` se inyecta para
 * poder probar el cableado con una sesión falsa sin arrancar un navegador, y
 * por defecto es Playwright (sólo el recorrido real lo usa).
 *
 * `lanzar` admite las dos formas que se usan:
 * - una función `() => sesión`, con `sesión = { page, cerrar }`;
 * - un lanzador `{ lanzar, cerrar }`, que además cierra el navegador al final
 *   (`cerrar()` del lanzador). La forma de función no cierra nada.
 */
export function crearArnes({
  lanzar = lanzadorPlaywright(),
  timeoutMs = 30_000,
  esperaEntreLandingsMs = esperaDelEntorno(),
} = {}) {
  const fuente = typeof lanzar === "function" ? { lanzar, cerrar: async () => {} } : lanzar;
  /** @type {Map<string, {doc: string, errores: string[], excepciones: string[]}>} */
  const documentos = new Map();
  /** Sesión actual: una pestaña, cerrada al empezar la landing siguiente. */
  let sesion = null;
  let page = null;
  /** Landings abiertas en esta corrida: la primera no espera a nadie. */
  let aperturas = 0;
  /** Acción real de cada formulario, leída ANTES de pulsar (diagnóstico nativo). */
  const accionesFormulario = new Map();
  /** Formularios cuyas dos señales se observaron de verdad antes de pulsar. */
  const formulariosListos = new Set();
  /** Altas de ESTA landing, tal como las vio la red (`status`, `cuerpo`, `fallo`). */
  let altasDeRed = [];
  /** Registro de cada petición de alta, por si llega su respuesta después. */
  let registrosDeRed = new Map();
  /** Lecturas de cuerpo en vuelo: `peticiones()` las espera antes de devolver. */
  let cuerposPendientes = [];
  /** El bloqueo de `wa.me` se instala UNA vez por sesión, antes del primer clic. */
  let whatsappBloqueado = false;

  async function abrirSesion() {
    if (sesion) return sesion;
    sesion = await fuente.lanzar();
    page = sesion.page;
    conectarRed();
    return sesion;
  }

  async function cerrarSesion() {
    const actual = sesion;
    sesion = null;
    page = null;
    altasDeRed = [];
    registrosDeRed = new Map();
    cuerposPendientes = [];
    whatsappBloqueado = false;
    if (!actual) return;
    await actual.cerrar?.();
  }

  /**
   * El corazón del cambio: cada POST a /api/lead se anota con la respuesta que
   * devolvió el servidor —estado y cuerpo— o con el motivo por el que no hubo
   * respuesta. Sin esto, «no salió ninguna petición» podía significar tres cosas.
   */
  function conectarRed() {
    page.on("request", (peticion) => {
      if (!esAltaDeRed(peticion)) return;
      const registro = {
        url: peticion.url(),
        metodo: "POST",
        status: 0,
        cuerpo: null,
        inicio: Date.now(),
        fin: null,
      };
      registrosDeRed.set(peticion, registro);
      altasDeRed.push(registro);
    });
    page.on("response", (respuesta) => {
      const peticion = respuesta.request();
      if (!esAltaDeRed(peticion)) return;
      const registro =
        registrosDeRed.get(peticion) ??
        { url: peticion.url(), metodo: "POST", status: 0, cuerpo: null, inicio: Date.now(), fin: null };
      if (!registrosDeRed.has(peticion)) {
        registrosDeRed.set(peticion, registro);
        altasDeRed.push(registro);
      }
      registro.status = respuesta.status();
      const lectura = respuesta
        .text()
        .then((texto) => {
          registro.cuerpo = parsearCuerpo(texto);
        })
        .catch(() => {
          // Un cuerpo que no se puede leer (redirección, 204) no invalida el estado.
        })
        .finally(() => {
          registro.fin = Date.now();
        });
      cuerposPendientes.push(lectura);
    });
    page.on("requestfailed", (peticion) => {
      if (!esAltaDeRed(peticion)) return;
      let registro = registrosDeRed.get(peticion);
      if (!registro) {
        registro = { url: peticion.url(), metodo: "POST", status: 0, cuerpo: null, inicio: Date.now(), fin: null };
        registrosDeRed.set(peticion, registro);
        altasDeRed.push(registro);
      }
      registro.fallo = peticion.failure()?.errorText ?? "la petición se cortó sin respuesta";
      registro.fin = Date.now();
    });
  }

  async function acumular() {
    const buffer = await page.evaluate(() => {
      const estado = window.__egoSmoke;
      if (!estado) return null;
      return JSON.parse(
        JSON.stringify({
          doc: estado.doc,
          errores: estado.errores,
          excepciones: estado.excepciones,
        }),
      );
    });
    if (buffer) documentos.set(buffer.doc, buffer);
  }

  async function acumularSinRomper() {
    try {
      await acumular();
    } catch {
      // La página puede estar navegando o bloqueada: lo ya acumulado sigue valiendo.
    }
  }

  /**
   * Abre la landing en una sesión nueva y mide el código HTTP del documento.
   * Empieza una landing nueva: la sesión anterior se cierra y lo acumulado se
   * descarta (si no, los errores y las altas de una landing se colarían en el
   * veredicto de la siguiente). El contexto nuevo deja el `sessionStorage` del
   * origen vacío, que es lo que hace que el píxel vuelva a disparar el lead.
   */
  async function abrirLanding(url) {
    // Ritmo, no reintento: la espera va ANTES de navegar, para que las altas no
    // salgan en ráfaga contra el límite por minuto de Sheets.
    if (aperturas > 0 && esperaEntreLandingsMs > 0) await pausa(esperaEntreLandingsMs);
    aperturas += 1;
    await cerrarSesion();
    documentos.clear();
    accionesFormulario.clear();
    formulariosListos.clear();
    await abrirSesion();

    let respuesta = null;
    try {
      respuesta = await page.goto(url, { waitUntil: "load", timeout: timeoutMs });
    } catch (error) {
      throw new Error(`la landing ${url} no terminó de cargar (${textoDe(error)})`);
    }
    // LandingLayout bloquea y devuelve el scroll durante 2,5 s tras `load`
    // (guarda anti auto-scroll de los WebView). Si el arnés rellena o pulsa en
    // esa ventana, el navegador devuelve la página arriba entre el scroll y el
    // clic: el clic cae donde el botón ya no está (o en otro control) y el POST
    // nunca sale. El guard deja `scroll-behavior` inline en `auto` mientras
    // dura; esperar a que lo suelte es la señal real, no un sleep fijo.
    try {
      await page.waitForFunction(() => document.documentElement.style.scrollBehavior !== "auto", undefined, {
        timeout: Math.min(timeoutMs, 20_000),
      });
    } catch (error) {
      throw new Error(`la landing ${url} no soltó el bloqueo de scroll de la carga (${textoDe(error)})`);
    }
    await acumular();
    return { status: respuesta ? respuesta.status() : 0, url: page.url() };
  }

  async function esperarFormulario(formulario, queEs = "el formulario") {
    try {
      await page.waitForSelector(formulario, { state: "visible", timeout: Math.min(timeoutMs, 25_000) });
    } catch (error) {
      throw new Error(`no se encontró ${queEs} ${formulario} (${textoDe(error)})`);
    }
  }

  /** Acción real del formulario (absoluta), o `null` si no se pudo leer. */
  async function accionDelFormulario(formulario) {
    try {
      const accion = await page.evaluate((sel) => {
        const form = document.querySelector(sel);
        if (!form) return null;
        return { accion: form.action || location.href, metodo: String(form.method || "get").toLowerCase() };
      }, formulario);
      if (accion?.accion) accionesFormulario.set(formulario, accion);
      return accion;
    } catch {
      return null;
    }
  }

  /**
   * El selector de la entrada tiene que casar EXACTAMENTE UN formulario.
   *
   * Una landing lleva la misma `form` varias veces (hero, bloques, cajón de
   * móvil: `instanceId`), así que un selector ancho casaría varias y el smoke
   * acabaría rellenando y enviando «la primera» sin que nadie lo hubiera
   * decidido: el rojo aparecería en un formulario que el smoke no eligió. Con
   * dos o más coincidencias se para y se dice, no se elige a ciegas.
   *
   * Lo que no se comprueba aquí: que las copias sean iguales. Son el MISMO
   * componente con distinto `instanceId`, así que no pueden divergir en marcado
   * sin que alguien escriba un componente aparte, y eso se ve en el diff. Es
   * regla de desarrollo, no comprobación automática.
   */
  async function comprobarInstanciaUnica(formulario) {
    let cuantos = null;
    try {
      cuantos = await page.evaluate(`document.querySelectorAll(${JSON.stringify(formulario)}).length`);
    } catch (error) {
      throw new Error(`no se pudo contar las instancias de ${formulario} (${textoDe(error)})`);
    }
    // Una sesión de mentira (las pruebas del arnés) no tiene documento que
    // contar: donde no se puede medir, no se inventa un veredicto.
    if (typeof cuantos !== "number") return;
    if (cuantos !== 1) {
      throw new Error(
        `el selector ${formulario} casa ${cuantos} formularios: el smoke envía UNA instancia y con dos o más no se sabe ` +
          `cuál. Acota el selector a la copia que se quiere enviar.`,
      );
    }
  }

  /**
   * Las señales que la página muestra AHORA para ESTE formulario.
   *
   * Se leen para explicar un rojo (y para no repetir «marca: sí» cuando el clic
   * no llegó), nunca para autorizar el paso.
   */
  async function leerSenales(formulario) {
    try {
      return await page.evaluate((sel) => {
        const elemento = document.querySelector(sel);
        const form = elemento
          ? elemento instanceof HTMLFormElement
            ? elemento
            : elemento.closest("form")
          : null;
        const contenedor = form ?? elemento;
        const isla = contenedor && typeof contenedor.closest === "function" ? contenedor.closest("astro-island") : null;
        return {
          existe: Boolean(elemento),
          esFormulario: Boolean(form),
          isla: isla ? { hidratada: !isla.hasAttribute("ssr") } : null,
          manejadorPropio: form
            ? form.dataset.bound === "true" || form.dataset.bound === "1" || form.dataset.sanchezBound === "1"
            : null,
          marcaPagina: document.documentElement.dataset.formBound === "true",
        };
      }, formulario);
    } catch {
      return null;
    }
  }

  /**
   * Deja el formulario listo ANTES de rellenar o pulsar.
   *
   * Con `client:visible` la isla no hidrata hasta que entra en el viewport, así
   * que primero se lleva el formulario a la vista y sólo después se espera. El
   * orden inverso (esperar y luego rellenar) era la carrera: la espera se
   * agotaba sin que la isla llegara a verse.
   *
   * Se exigen DOS condiciones observadas en la página, las dos del formulario:
   *
   * 1. la `astro-island` que lo CONTIENE ya no lleva `[ssr]` (hidrató);
   * 2. el propio `HTMLFormElement` lleva su manejador (`data-bound`), no el de
   *    la página. La marca `<html data-form-bound>` NO es puerta: la enciende
   *    el listener de cualquier formulario de la landing, así que se satisface
   *    por accidente y daba por listo un formulario que no lo estaba.
   *
   * Las dos señales son del formulario y se exigen SIEMPRE: ninguna landing
   * declara una excepción, porque delegar en `document` es justo lo que dejaba
   * pasar un formulario sin señal propia.
   *
   * Las dos esperan con el MISMO tope (no uno por espera) y cada una falla con
   * su causa nombrada; nunca se sigue a ciegas ni se espera un tiempo fijo.
   */
  async function prepararFormulario(formulario, queEs = "el formulario") {
    await esperarFormulario(formulario, queEs);
    try {
      await page.evaluate((sel) => {
        const form = document.querySelector(sel);
        if (form && typeof form.scrollIntoView === "function") {
          form.scrollIntoView({ block: "center", inline: "nearest" });
        }
      }, formulario);
    } catch {
      // Sin scroll, las esperas de listo siguen siendo las mismas.
    }
    const tope = Math.min(timeoutMs, TOPE_VINCULACION_MS);
    const segundos = Math.round(tope / 1000);
    const limite = Date.now() + tope;
    try {
      // Condición 1: la isla de ESTE formulario, no la de la página. Se lleva el
      // formulario a la vista ANTES, para que una isla `client:visible` pueda
      // hidratar.
      await page.waitForFunction(islaDelFormularioHidratada, formulario, { timeout: tope });
    } catch (error) {
      const senales = await leerSenales(formulario);
      // La señal que se acaba de esperar y no llegó se nombra siempre, aunque la
      // lectura de estado no se pueda hacer: es el hecho que produjo el rojo.
      const faltan = señalesQueFaltan(senales);
      const islaFaltante = "isla sin hidratar (astro-island[ssr])";
      if (!faltan.includes(islaFaltante)) faltan.unshift(islaFaltante);
      throw new Error(
        `la isla del formulario ${formulario} no hidrató en ${segundos} s: sigue con el render de servidor ` +
          `(astro-island[ssr]) y el arnés no rellena ni pulsa sobre HTML del servidor. ` +
          `Señal que faltó: ${faltan.join(" y ")}. ` +
          `Estado del formulario: ${describirSenales(senales)} (${textoDe(error)})`,
      );
    }
    try {
      // Condición 2: el manejador del FORMULARIO. El tope es el que queda del
      // paso, no otro completo: las dos señales comparten el mismo límite.
      await page.waitForFunction(formularioConManejadorPropio, formulario, {
        timeout: Math.max(1, limite - Date.now()),
      });
    } catch (error) {
      const senales = await leerSenales(formulario);
      const faltan = señalesQueFaltan(senales);
      const manejadorFaltante = "sin manejador propio del formulario (data-bound)";
      if (!faltan.includes(manejadorFaltante)) faltan.push(manejadorFaltante);
      throw new Error(
        `el formulario ${formulario} no registró su propio manejador de submit en ${segundos} s: ` +
          `la marca de página no vale como señal porque la puede encender otro formulario. ` +
          `Señal que faltó: ${faltan.join(" y ")}. ` +
          `Estado del formulario: ${describirSenales(senales)} (${textoDe(error)})`,
      );
    }
    formulariosListos.add(formulario);
    await comprobarInstanciaUnica(formulario);
    return accionDelFormulario(formulario);
  }

  /**
   * Avanza un paso de un asistente multipaso.
   *
   * `boton` es el control que hace avanzar (`Siguiente`, o el propio submit de
   * un paso intermedio). Es OPCIONAL porque hay asistentes que cambian de paso
   * al marcar la respuesta, sin botón: en los dos casos la prueba de que el
   * paso cambió es la misma, que el selector del paso siguiente esté visible.
   * Sin esa espera se rellenaría el paso siguiente antes de que exista.
   */
  async function avanzar(boton, siguienteFormulario) {
    if (boton) {
      try {
        await pulsarBoton(boton, `pulsar ${boton} para avanzar`);
      } catch (error) {
        throw new Error(`no se pudo pulsar ${boton} para avanzar (${textoDe(error)})`);
      }
    }
    if (!siguienteFormulario) {
      throw new Error("paso sin botón y sin paso siguiente declarado: no se puede avanzar");
    }
    await esperarFormulario(siguienteFormulario, "el paso siguiente");
    await acumularSinRomper();
    return urlActual();
  }

  /**
   * Enumera los campos REALES del formulario declarado.
   *
   * Cuenta como dato del paciente todo `input`/`select`/`textarea` con `name`
   * que esté visible; no cuentan los `type="hidden"`, los botones ni el
   * honeypot (vive en un contenedor oculto). Para los ignorados que no se ven,
   * `todos` trae todos los nombres del formulario, que es donde se comprueba
   * que un ignorado declarado sigue existiendo.
   *
   * Los campos declarados se resuelven en ESTA página: los selectores por id (el
   * formulario de Trinidad) no dicen su `name`, así que se lee del elemento.
   */
  async function leerCampos(formulario, campos) {
    try {
      return await page.evaluate(
        ([sel, declarados]) => {
          const raiz = document.querySelector(sel);
          if (!raiz) return null;
          // Sin caja no hay campo que un humano pueda rellenar: cubre los
          // contenedores `hidden`/`display:none` del honeypot y los pasos que
          // todavía no se han revelado.
          const visible = (elemento) => {
            if (!elemento || elemento.hidden) return false;
            if (String(elemento.type || "").toLowerCase() === "hidden") return false;
            if (typeof elemento.checkVisibility === "function") return elemento.checkVisibility();
            return elemento.getClientRects().length > 0;
          };
          // El botón de envío nunca es un dato del paciente.
          const noEsDato = new Set(["hidden", "submit", "button", "reset", "image", "file"]);
          const presentes = [...raiz.querySelectorAll("input[name], select[name], textarea[name]")]
            .filter((elemento) => !noEsDato.has(String(elemento.type || "").toLowerCase()))
            .filter(visible)
            .map((elemento) => elemento.name)
            .filter(Boolean);
          const todos = [...raiz.querySelectorAll("[name]")].map((elemento) => elemento.name).filter(Boolean);
          const leidos = declarados.map((campo) => {
            const elemento = document.querySelector(campo.sel);
            return {
              sel: campo.sel,
              accion: campo.accion,
              exige: campo.exige !== false,
              existe: Boolean(elemento),
              name: elemento && elemento.name ? elemento.name : null,
            };
          });
          return { presentes: [...new Set(presentes)], todos: [...new Set(todos)], declarados: leidos };
        },
        [formulario, campos ?? []],
      );
    } catch {
      return null;
    }
  }

  /**
   * El formulario que hay delante tiene que ser el que la entrada declara.
   *
   * Un campo declarado que ya no está y un campo que la entrada no declara son
   * el mismo fallo (el config y la página cuentan historias distintas) y los dos
   * frenan el recorrido: un flujo que no es el declarado no está probado.
   *
   * Los campos que se exigen son los del PASO; para lo que sobra cuenta todo lo
   * que la entrada declara de esa landing, porque una variante puede dejar un
   * campo sin rellenar a propósito.
   */
  async function exigirCampos(formulario, campos) {
    const exigidos = new Map((campos ?? []).map((campo) => [campo.sel, { sel: campo.sel, accion: campo.accion }]));
    const declarados = [...exigidos.values()];
    for (const campo of camposDeLaEntrada(formulario)) {
      if (!campo?.sel || exigidos.has(campo.sel)) continue;
      declarados.push({ sel: campo.sel, accion: campo.accion, exige: false });
    }
    const lectura = await leerCampos(formulario, declarados);
    // Sin raíz no hay nada que comparar: de eso ya se queja `prepararFormulario`.
    if (!lectura) return;
    const causas = compruebaCampos({
      formulario,
      declarados: lectura.declarados,
      presentes: lectura.presentes,
      todos: lectura.todos,
      integrados: integradosDeFormulario(formulario),
    });
    if (causas.length > 0) {
      throw new Error(`el formulario ${formulario} no es el que el smoke declara: ${causas.join("; ")}`);
    }
  }

  /** Rellena y marca los campos declarados; si uno no está, lo dice con su selector. */
  async function rellenar(formulario, campos) {
    await prepararFormulario(formulario);
    await exigirCampos(formulario, campos);
    for (const campo of campos ?? []) {
      try {
        if (campo.accion === "marcar") {
          await marcar(campo.sel);
        } else if (campo.accion === "fijar") {
          // El honeypot vive en un contenedor oculto: `fill` exige un elemento
          // visible y fallaría, así que el valor se escribe en el DOM (que es
          // lo que lee `FormData`, igual que un robot que rellena a ciegas).
          await fijarValor(campo.sel, campo.valor);
        } else {
          await page.fill(campo.sel, String(campo.valor ?? ""), { timeout: 5_000 });
        }
      } catch (error) {
        throw new Error(`campo no encontrado: ${campo.sel} (${textoDe(error)})`);
      }
    }
  }

  /**
   * Marca un `radio` o un `checkbox` como lo haría una persona.
   *
   * Las landings visten las opciones como tarjetas: el `input` queda oculto
   * (`opacity: 0`, `sr-only`) y el clic lo recibe el `label` que lo envuelve.
   * Playwright no pulsa un control así aunque exista —no es visible ni recibe
   * el clic en su punto—, pero quien rellena el formulario pulsa la tarjeta, no
   * el `input`. Por eso se busca su etiqueta asociada y se pulsa esa:
   * `element.labels` da las dos formas que valen, el `label[for=id]` y el
   * `label` ancestro. La etiqueta se marca con un atributo temporal para
   * poder pulsarla por selector único (las tarjetas no llevan id) y se limpia
   * después.
   *
   * Sólo si el control no declara ninguna etiqueta se marca directamente con
   * `check({ force: true })`, que cambia el estado sin exigir visibilidad.
   *
   * La tarjeta se pulsa por coordenadas (`pulsarBoton`) y no con `page.click`
   * porque algunas llevan una animación de latido infinita
   * (`kp-choice-pulse`): Playwright las declara inestables y se queda esperando
   * a que dejen de moverse, y nunca dejan.
   */
  async function marcar(selector) {
    const etiqueta = await page.evaluate((sel) => {
      const control = document.querySelector(sel);
      if (!control || !("labels" in control)) return null;
      const label = [...(control.labels ?? [])].find(Boolean);
      if (!label) return null;
      const marca = `smoke-marca-${Math.random().toString(36).slice(2)}`;
      label.setAttribute("data-smoke-marca", marca);
      return `[data-smoke-marca="${marca}"]`;
    }, selector);
    if (!etiqueta) {
      await page.locator(selector).check({ force: true, timeout: Math.min(timeoutMs, 25_000) });
      return;
    }
    try {
      await pulsarBoton(etiqueta);
    } finally {
      await page
        .evaluate((sel) => {
          document.querySelector(sel)?.removeAttribute("data-smoke-marca");
        }, etiqueta)
        .catch(() => {});
    }
  }

  /** Escribe el valor de un input sin exigir que sea visible (honeypot). */
  async function fijarValor(selector, valor) {
    const encontrado = await page.evaluate(
      ([sel, texto]) => {
        const elemento = document.querySelector(sel);
        if (!elemento) return false;
        elemento.value = texto;
        elemento.dispatchEvent(new Event("input", { bubbles: true }));
        elemento.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      },
      [selector, String(valor ?? "")],
    );
    if (!encontrado) throw new Error(`campo no encontrado: ${selector}`);
  }

  /** Texto del mensaje de rechazo que el formulario muestra (o null). */
  async function mensajeError(selector) {
    try {
      return await page.evaluate((sel) => {
        const elemento = document.querySelector(sel);
        if (!elemento) return null;
        return { texto: (elemento.textContent || "").trim(), oculto: Boolean(elemento.hidden) };
      }, selector);
    } catch {
      return null;
    }
  }

  /** URL actual. `page.url()` es sincrónica en Playwright; la firma se conserva. */
  async function urlActual() {
    try {
      return page.url();
    } catch {
      return "";
    }
  }

  /**
   * Botón de envío del paso: el declarado en la configuración o, si no lo hay,
   * el submit de dentro del formulario.
   */
  function selectorBoton(formulario, boton) {
    return boton || `${formulario} button[type="submit"], ${formulario} input[type="submit"]`;
  }

  /**
   * Pulsa el control en un punto que de verdad lo recibe.
   *
   * En landings largas hay controles fijos (CTA adhesiva, flotantes) que pueden
   * tapar el botón de envío. Un clic a ciegas en el centro acaba en el overlay:
   * no sale ningún POST y el rojo parece del formulario. Se busca un punto del
   * botón visible con `elementFromPoint`; si no hay ninguno, se delega en
   * `page.click`, que además lleva el objetivo a la vista.
   */
  async function pulsarBoton(boton, etiqueta = "pulsar el control") {
    let punto = null;
    try {
      punto = await page.evaluate((sel) => {
        const elemento = document.querySelector(sel);
        if (!elemento) return null;
        elemento.scrollIntoView?.({ block: "center", inline: "nearest" });
        const caja = elemento.getBoundingClientRect();
        const xs = [caja.left + caja.width / 2, caja.left + caja.width / 4, caja.left + (caja.width * 3) / 4];
        const ys = [caja.top + caja.height / 2, caja.top + caja.height / 4, caja.top + (caja.height * 3) / 4];
        for (const y of ys) {
          for (const x of xs) {
            const encima = document.elementFromPoint(x, y);
            if (encima && (encima === elemento || elemento.contains(encima))) return { x, y };
          }
        }
        return null;
      }, boton);
    } catch {
      punto = null;
    }
    if (punto) {
      await page.mouse.click(punto.x, punto.y);
      return;
    }
    await page.click(boton, { timeout: Math.min(timeoutMs, 25_000) });
  }

  async function estadoBoton(selector) {
    return page.evaluate((sel) => {
      const boton = document.querySelector(sel);
      if (!boton) return null;
      const etiqueta = "value" in boton && boton.value ? boton.value : (boton.textContent || "");
      return {
        deshabilitado: Boolean(boton.disabled),
        ariaBusy: boton.getAttribute("aria-busy"),
        etiqueta: etiqueta.trim(),
      };
    }, selector);
  }

  function contarAltas() {
    return altasDeRed.length;
  }

  /**
   * Espera a que el control de envío sea de verdad pulsable (visible y
   * habilitado) antes de pulsarlo.
   *
   * Es la señal real del DOM que faltaba. En los asistentes multipaso el botón
   * de envío del paso lo enseña el propio manejador ya hidratado (en el paso 2
   * de KP, `syncFlow()` es quien quita el `hidden` de `[data-submit-area]`):
   * mientras no se vea, el formulario no está listo y pulsar sería un envío
   * nativo del navegador, que recarga la misma página con los campos en la URL
   * y deja el recorrido a medias. No hay `sleep`: se espera al DOM y, si no
   * llega, el rojo lo dice con ese nombre.
   */
  async function esperarBotonDeEnvio(boton) {
    try {
      await page.waitForSelector(boton, { state: "visible", timeout: Math.min(timeoutMs, 25_000) });
    } catch (error) {
      throw new Error(
        `el botón de envío ${boton} no está visible: el formulario no está listo para enviar (${textoDe(error)})`,
      );
    }
  }

  /**
   * Lo que la página sabe cuando un envío no llega a su destino: el mensaje que
   * el formulario muestra al usuario y si los campos viajaron en la URL. Las
   * altas NO se leen de aquí: se observan en la red.
   */
  async function evidenciaDeLaPagina(formulario) {
    try {
      return await page.evaluate((sel) => {
        const formulario = document.querySelector(sel);
        const alertas = [...document.querySelectorAll('[role="alert"], [data-form-error], [data-kp-lead-error]')]
          .filter((elemento) => {
            if (!elemento || typeof elemento.textContent !== "string") return false;
            const estilo = window.getComputedStyle ? window.getComputedStyle(elemento) : null;
            const oculto = elemento.hidden || (estilo && (estilo.display === "none" || estilo.visibility === "hidden"));
            return !oculto && elemento.textContent.trim().length > 0;
          })
          .map((elemento) => elemento.textContent.trim().replace(/\s+/g, " "));
        // Firma del envío nativo: los campos del formulario viajan en la URL.
        const nombres = new Set(
          formulario ? [...formulario.querySelectorAll("input[name]")].map((input) => input.name).filter(Boolean) : [],
        );
        let envioNativo = false;
        try {
          envioNativo = [...new URLSearchParams(location.search).keys()].some((clave) => nombres.has(clave));
        } catch {
          envioNativo = false;
        }
        return { alerta: alertas.join(" · "), envioNativo };
      }, formulario);
    } catch {
      return null;
    }
  }

  /**
   * Espera la respuesta del alta EN LA RED (no una marca de la página) y la
   * devuelve con su estado, o el motivo por el que no hubo respuesta.
   */
  function esperarAltaEnRed() {
    let terminado = false;
    let resolver;
    const promesa = new Promise((listo) => {
      resolver = listo;
    });
    const terminar = (resultado) => {
      if (terminado) return;
      terminado = true;
      clearTimeout(temporizador);
      page.off("response", alResponder);
      page.off("requestfailed", alFallar);
      resolver(resultado);
    };
    const alResponder = (respuesta) => {
      if (!esAltaDeRed(respuesta.request())) return;
      terminar({ respuesta: { status: respuesta.status(), url: respuesta.request().url() } });
    };
    const alFallar = (peticion) => {
      if (!esAltaDeRed(peticion)) return;
      terminar({
        fallo: {
          url: peticion.url(),
          texto: peticion.failure()?.errorText ?? "la petición se cortó sin respuesta",
        },
      });
    };
    const temporizador = setTimeout(() => terminar({ sinPeticion: true }), Math.min(timeoutMs, 25_000));
    page.on("response", alResponder);
    page.on("requestfailed", alFallar);
    return { promesa, cancelar: () => terminar({ sinPeticion: true }) };
  }

  /**
   * Bloquea la navegación real a WhatsApp ANTES del clic.
   *
   * El smoke no puede abrir `wa.me` ni la app: el clic se mide, el mensaje no se
   * envía. Se enruta en el contexto cuando existe (así también cubre el popup de
   * `target="_blank"`) y, si no, en la pestaña.
   */
  async function bloquearNavegacionWhatsApp() {
    if (whatsappBloqueado) return;
    const destino = typeof page.context === "function" ? page.context() : page;
    const bloquear = (ruta) => ruta.abort("blockedbyclient");
    if (typeof destino?.route === "function") {
      await destino.route(/https?:\/\/(?:www\.)?wa\.me\//i, bloquear);
      await destino.route(/https?:\/\/(?:www\.)?api\.whatsapp\.com\//i, bloquear);
    } else if (typeof page.route === "function") {
      await page.route(/https?:\/\/(?:www\.)?wa\.me\//i, bloquear);
      await page.route(/https?:\/\/(?:www\.)?api\.whatsapp\.com\//i, bloquear);
    }
    whatsappBloqueado = true;
  }

  /**
   * Espera la respuesta de `/api/whatsapp-click` EN LA RED, con su cuerpo. El
   * clic usa `sendBeacon`, así que la respuesta no está en `fetch`: Playwright
   * la ve igual y aquí se lee.
   */
  function esperarWhatsAppEnRed() {
    let terminado = false;
    let resolver;
    const promesa = new Promise((listo) => {
      resolver = listo;
    });
    const terminar = (resultado) => {
      if (terminado) return;
      terminado = true;
      clearTimeout(temporizador);
      page.off("response", alResponder);
      page.off("requestfailed", alFallar);
      resolver(resultado);
    };
    const alResponder = (respuesta) => {
      const peticion = respuesta.request();
      if (!esClicWhatsAppDeRed(peticion)) return;
      const status = respuesta.status();
      const url = peticion.url();
      // El cuerpo ENVIADO es el criterio de la fila (SLUG, BOTON, SECCION). La
      // respuesta ya se leía; ahora también se lee lo que salió del navegador.
      const crudo = typeof peticion.postData === "function" ? peticion.postData() : null;
      const enviado = crudo ? parsearCuerpo(crudo) : null;
      respuesta
        .text()
        .then((texto) => {
          let cuerpo = texto;
          try {
            cuerpo = JSON.parse(texto);
          } catch {
            // Un cuerpo no JSON se conserva como texto para el rojo.
          }
          terminar({ respuesta: { status, url, cuerpo }, enviado });
        })
        .catch(() => terminar({ respuesta: { status, url, cuerpo: null }, enviado }));
    };
    const alFallar = (peticion) => {
      if (!esClicWhatsAppDeRed(peticion)) return;
      terminar({
        fallo: `${peticion.failure()?.errorText ?? "la petición se cortó sin respuesta"} (${peticion.url()})`,
      });
    };
    const temporizador = setTimeout(() => terminar({ sinPeticion: true }), Math.min(timeoutMs, 25_000));
    page.on("response", alResponder);
    page.on("requestfailed", alFallar);
    return { promesa, cancelar: () => terminar({ sinPeticion: true }) };
  }

  /**
   * Pulsa el botón de WhatsApp declarado y devuelve la respuesta REAL del
   * endpoint. No envía ningún mensaje: la ruta a `wa.me` está abortada.
   *
   * El clic se dispara sobre el elemento (`element.click()`): en landings como
   * Lahera el botón flotante está oculto hasta hacer scroll y `page.click` se
   * quedaría esperando a que sea visible, mientras que el listener de documento
   * (el que mide) sí recibe este clic. Para los `<button data-wa>` que abren un
   * diálogo se espera además a que el diálogo declarado esté visible.
   */
  async function pulsarWhatsApp(declaracion) {
    const selector = declaracion?.selector;
    if (!selector) throw new Error("la landing no declara selector de WhatsApp");
    const info = await page
      .evaluate((sel) => {
        const elemento = document.querySelector(sel);
        if (!elemento) return null;
        const controls = elemento.getAttribute ? elemento.getAttribute("aria-controls") : "";
        return {
          tag: elemento.tagName ? String(elemento.tagName).toLowerCase() : "",
          controls: controls ? String(controls).trim() : "",
        };
      }, selector)
      .catch(() => null);
    if (!info) throw new Error(`no se encontró el botón de WhatsApp declarado: ${selector}`);

    await bloquearNavegacionWhatsApp();
    const espera = esperarWhatsAppEnRed();
    let resultado;
    try {
      const pulsado = await page.evaluate((sel) => {
        const elemento = document.querySelector(sel);
        if (!elemento) return false;
        elemento.click();
        return true;
      }, selector);
      if (!pulsado) throw new Error(`el botón de WhatsApp ${selector} desapareció antes del clic`);
      if (info.controls) {
        await page
          .waitForSelector(`#${String(info.controls).replace(/([^a-zA-Z0-9_-])/g, "\\$1")}`, {
            state: "visible",
            timeout: Math.min(timeoutMs, 5_000),
          })
          .catch(() => {});
      }
      resultado = await espera.promesa;
    } finally {
      espera.cancelar();
    }

    if (!resultado?.respuesta) {
      const causa = resultado?.fallo
        ? `la petición POST a /api/whatsapp-click no obtuvo respuesta: ${resultado.fallo}`
        : "no salió ninguna petición POST a /api/whatsapp-click: el clic no llegó al botón o su listener no envió el beacon";
      throw new Error(`no se pudo medir el clic de WhatsApp ${selector}: ${causa}`);
    }
    await acumularSinRomper();
    return { respuesta: resultado.respuesta, enviado: resultado.enviado ?? null };
  }


  /**
   * El rojo de un envío que no llegó a /api/lead. Nombra la causa con lo que la
   * red y la página dicen: la petición que no obtuvo respuesta (con su motivo),
   * el envío nativo sin manejador, la navegación sin POST o el clic que no llegó.
   *
   * `senales` son las que la página muestra AHORA para ESTE formulario (isla y
   * manejador propio). Se nombran para decir qué faltó; y si ninguna falta, se
   * dice expresamente que el rojo NO es de vinculación: es lo contrario de la
   * línea «marca de vinculación: sí» que se contradecía con «el clic no llegó».
   */
  function explicarEnvio({ formulario, accionGuardada, urlAntes, urlFinal, evidencia, resultado, senales }) {
    const nativo = esEnvioNativo({
      urlFinal,
      envioNativo: evidencia?.envioNativo,
      accionFormulario: accionGuardada,
    });
    const partes = [];
    if (resultado?.fallo) {
      partes.push(
        `la petición POST a /api/lead no obtuvo respuesta del servidor: ${resultado.fallo.texto} (${resultado.fallo.url})`,
      );
    } else if (nativo) {
      partes.push(
        `el formulario hizo el envío nativo: el manejador no cortó el submit y el navegador siguió la acción ${urlFinal}`,
      );
    } else if (urlAntes && urlFinal && !coincideAccion(urlFinal, urlAntes)) {
      partes.push(`no salió ninguna petición a /api/lead: la página navegó de ${urlAntes} a ${urlFinal} sin POST`);
    } else {
      partes.push("no salió ninguna petición a /api/lead: no hubo POST ni navegación, el clic no llegó al botón");
    }

    const aLaVista = String(evidencia?.alerta ?? "").trim();
    if (aLaVista) partes.push(`la página muestra: «${aLaVista}»`);
    partes.push(`acción guardada del formulario: ${accionGuardada ?? "(sin acción)"}`);
    partes.push(`estado del formulario: ${describirSenales(senales)}`);
    const faltan = señalesQueFaltan(senales);
    if (faltan.length > 0) {
      partes.push(`señal que faltó: ${faltan.join(" y ")}`);
    } else if (senales) {
      partes.push(
        `las dos señales del formulario (isla hidratada y manejador propio) estaban puestas` +
          `${formulariosListos.has(formulario) ? " al pulsar y siguen puestas" : ""}: el rojo no es de vinculación`,
      );
    }
    const erroresVistos = capturarErrores().consola.filter(Boolean).slice(-3).join(" · ");
    if (erroresVistos) partes.push(`errores de consola: ${erroresVistos}`);

    return `el formulario ${formulario} no llegó a enviar a /api/lead: ${partes.join("; ")}`;
  }

  /**
   * Pulsa enviar con la respuesta retenida en la página, así el botón se puede
   * observar en vuelo, y espera la respuesta REAL de /api/lead en la red.
   * Devuelve el estado del botón y cuántas altas se han abierto.
   */
  async function enviar(formulario, botonDeclarado) {
    const accion = await prepararFormulario(formulario);
    const boton = selectorBoton(formulario, botonDeclarado);
    await esperarBotonDeEnvio(boton);
    const urlAntes = await urlActual();
    await page.evaluate(() => {
      if (window.__egoSmoke) window.__egoSmoke.retencion = { activa: true, usada: false, soltar: null };
    });
    const espera = esperarAltaEnRed();
    let resultado;
    try {
      await pulsarBoton(boton, "pulsar enviar");
      resultado = await espera.promesa;
    } finally {
      espera.cancelar();
    }
    if (!resultado?.respuesta) {
      const evidencia = await evidenciaDeLaPagina(formulario);
      const urlFinal = await urlActual();
      const senales = await leerSenales(formulario);
      throw new Error(
        explicarEnvio({
          formulario,
          accionGuardada: accion?.accion ?? accionesFormulario.get(formulario)?.accion,
          urlAntes,
          urlFinal,
          evidencia,
          resultado,
          senales,
        }),
      );
    }
    const estado = await estadoBoton(boton);
    const altas = contarAltas();
    await acumular();
    return { boton: estado, altas, respuesta: resultado.respuesta };
  }

  /**
   * El gesto que duplicó un lead de verdad: otro clic y un submit programático
   * mientras el primero sigue en vuelo. Devuelve el número de altas después.
   */
  async function segundoIntento(formulario, botonDeclarado) {
    const boton = selectorBoton(formulario, botonDeclarado);
    const caja = await page.evaluate((sel) => {
      const elemento = document.querySelector(sel);
      if (!elemento) return null;
      elemento.scrollIntoView({ block: "center" });
      const rect = elemento.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }, boton);
    if (caja) await page.mouse.click(caja.x, caja.y);
    await page.evaluate((sel) => {
      const elemento = document.querySelector(sel);
      if (!elemento) return;
      const formulario = elemento.closest("form") ?? elemento;
      formulario.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
    }, boton);
    await page.waitForTimeout(300);
    return { altas: contarAltas() };
  }

  async function soltar() {
    await page.evaluate(() => {
      const retencion = window.__egoSmoke && window.__egoSmoke.retencion;
      if (retencion && retencion.soltar) retencion.soltar();
    });
  }

  /** Espera un poco sin romper el recorrido si la pestaña está navegando. */
  async function pausa(ms) {
    try {
      await page.waitForTimeout(ms);
    } catch {
      await new Promise((resolver) => setTimeout(resolver, ms));
    }
  }

  /**
   * Espera la redirección al destino declarado y suelta la respuesta retenida.
   *
   * Si el destino no llega, el rojo NO se queda en «la URL final fue …»: se
   * recoge lo que la red tiene (la respuesta REAL de /api/lead, con su estado y
   * su cuerpo), el mensaje que enseña el formulario y si hubo un envío nativo,
   * y se nombra la causa. El destino se sigue exigiendo igual (sigue siendo
   * rojo); lo que cambia es que el rojo se puede leer.
   */
  async function esperarRedirect(espera, { timeout = Math.min(timeoutMs, 20_000), formulario } = {}) {
    const urlInicio = await urlActual();
    if (coincideEspera(urlInicio, espera)) {
      await soltar();
      await acumularSinRomper();
      return urlInicio;
    }
    try {
      await soltar();
    } catch (error) {
      throw new Error(`no se pudo soltar la respuesta retenida (${textoDe(error)})`);
    }
    const limite = Date.now() + timeout;
    let ultima = urlInicio;
    while (Date.now() < limite) {
      await pausa(250);
      try {
        ultima = await urlActual();
      } catch {
        continue; // navegando: la URL todavía no está disponible
      }
      if (coincideEspera(ultima, espera)) {
        await page.waitForLoadState("load", { timeout: Math.min(timeoutMs, 25_000) }).catch(() => {});
        await acumularSinRomper();
        return ultima;
      }
    }
    // El bucle sólo sale por tiempo o por destino cumplido: aquí el destino no
    // llegó, así que se explica con la evidencia de la página y de la red.
    const evidencia = formulario ? await evidenciaDeLaPagina(formulario) : null;
    const errores = capturarErrores().consola.filter(Boolean).slice(-3);
    const senales = formulario ? await leerSenales(formulario) : null;
    throw new Error(
      explicarFalloDeDestino({
        espera,
        urlFinal: ultima,
        urlInicial: urlInicio,
        peticiones: await peticiones(),
        alerta: evidencia?.alerta,
        envioNativo: evidencia?.envioNativo,
        accionFormulario: formulario ? accionesFormulario.get(formulario)?.accion : undefined,
        estadoFormulario: formulario ? describirSenales(senales) : undefined,
        faltan: formulario ? señalesQueFaltan(senales) : undefined,
        errores,
      }),
    );
  }

  /** Errores de consola y excepciones de todos los documentos del recorrido. */
  function capturarErrores() {
    const consola = [];
    const excepciones = [];
    for (const buffer of documentos.values()) {
      consola.push(...buffer.errores);
      excepciones.push(...buffer.excepciones);
    }
    return { consola, excepciones };
  }

  /**
   * Altas a /api/lead de esta landing, con lo que devolvió el servidor: estado,
   * cuerpo (`lead_id`, `ok`, `error`) y, si no hubo respuesta, el motivo.
   */
  async function peticiones() {
    await Promise.all(cuerposPendientes);
    return altasDeRed.map((registro) => ({ ...registro }));
  }

  /**
   * Eventos del píxel emitidos en la página actual, leídos de la marca que
   * deja `PixelManager` (`window.__pixelEventos`). Sirve para exigir que
   * `user_lead` se disparó donde debe y que NO se disparó donde no debe.
   */
  async function eventosPixel() {
    try {
      return await page.evaluate(() => (window.__pixelEventos || []).slice());
    } catch {
      return [];
    }
  }

  /**
   * Los `[data-wa]` que hay en la página al abrirla. La declaración de la
   * entrada se contrasta con esto: un botón sin declarar no puede pasar
   * inadvertido ni una declaración puede quedar sin botón.
   */
  async function botonesWhatsApp() {
    try {
      return await page.evaluate(() =>
        [...document.querySelectorAll("[data-wa]")].map((elemento) => ({
          sitio: elemento.getAttribute("data-wa") || "",
          id: elemento.id || "",
          texto: String(elemento.textContent || elemento.getAttribute("aria-label") || "")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 80),
        })),
      );
    } catch {
      // Sin medición no se inventa un veredicto: el campo no viaja.
      return null;
    }
  }

  async function cerrar() {
    await cerrarSesion();
    await fuente.cerrar?.();
  }

  return {
    abrirLanding,
    rellenar,
    avanzar,
    fijarValor,
    mensajeError,
    urlActual,
    enviar,
    pulsarWhatsApp,
    botonesWhatsApp,
    segundoIntento,
    esperarRedirect,
    soltar,
    pausa,
    capturarErrores,
    peticiones,
    eventosPixel,
    cerrar,
    // Sinónimos en español para lo que el recorrido necesita puntualmente.
    acumular,
    acumularSinRomper,
  };
}
