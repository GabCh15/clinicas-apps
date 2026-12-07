/**
 * Arnés de smoke sobre ego-lite.
 *
 * Una sola pestaña de agente, reutilizada para todas las landings del recorrido
 * (nunca una pestaña nueva por landing): el TaskSpace del proyecto se abre una
 * vez y la Page `p1` se navega con `goto()`.
 *
 * Qué mide, sin intercepción de red (ego-lite no la tiene):
 * - el código HTTP del documento (`performance…responseStatus`),
 * - los errores de consola y las excepciones de página, desde el primer script
 *   del documento (el hook se instala antes de que corra la página),
 * - cada POST a /api/lead, con su estado y su cuerpo,
 * - el estado del botón mientras la petición está en vuelo: la respuesta se
 *   RETIENE (no se falsea) para poder observar el botón deshabilitado y
 *   comprobar que un segundo clic no abre otro POST.
 *
 * Lo que NO puede hacer: forzar una respuesta (un 500, por ejemplo) ni leer
 * peticiones que no pasen por `fetch` de la página. Esa parte de las antiguas
 * specs de Playwright queda documentada en `odd/tasks/plan-calidad-landings.md`.
 *
 * Asistentes multipaso: `avanzar()` cambia de paso (pulsa el botón declarado y
 * espera visible el selector del paso siguiente) y `enviar()` acepta el botón
 * de envío declarado cuando no es un `[type="submit"]` del propio formulario.
 *
 * Antes de pulsar, `enviar()` exige que el botón de envío esté VISIBLE: en los
 * asistentes el control lo enseña el propio manejador ya hidratado, así que su
 * visibilidad es la señal real de que el formulario está listo (pulsar antes
 * sería un envío nativo del navegador). Y si el destino declarado no llega, el
 * rojo nombra la causa —la respuesta de /api/lead, el mensaje que enseña el
 * formulario o un envío nativo— en vez de dejar sólo la URL final.
 */
import { coincideAccion, coincideEspera, compruebaCampos, esEnvioNativo, explicarFalloDeDestino } from "./plan.mjs";
import { camposDeLaEntrada, integradosDeFormulario } from "./landings.config.mjs";

/** Nombre del TaskSpace del proyecto: se reutiliza entre ejecuciones si sigue vivo. */
export const NOMBRE_ESPACIO = "smoke landings";

/**
 * Ritmo por defecto entre landing y landing, en milisegundos. No es un
 * reintento: cada alta cuesta varias llamadas a Google Sheets y la ráfaga de
 * landings seguidas chocaba con el límite por minuto (`429`). Se ajusta con
 * `--espera=<ms>` en `npm run smoke` (0 = sin ritmo).
 *
 * Con 1.200 ms quedaban ráfagas que el backend resolvía con su fallback
 * (`redirect` a /gracias sin `lead_id`, «el alta no se guardó»): el smoke lo
 * veía como rojo intermitente en la primera alta de una clínica. Con 4 s las
 * escrituras quedan por debajo de 15/min y la causa deja de aparecer.
 */
// Ritmo entre landings. Estaba en 1.200 ms y hubo que subirlo a 4.000 cuando el
// servidor perdía la primera escritura tras una ráfaga; con el reintento del 429
// en el cliente de Sheets (400/800/1600 ms) ese fallo ya no cuesta un alta, así
// que se queda en 2.000: la mitad de tiempo sin volver a la ráfaga original.
export const ESPERA_ENTRE_LANDINGS_MS = 2_000;

/**
 * Tope para que el formulario deje su marca de vinculación una vez a la vista.
 * No es un reintento: si no se vincula, el rojo lo dice con esta causa.
 */
export const TOPE_VINCULACION_MS = 10_000;

/** La espera configurada en el entorno del proceso, con el valor por defecto si no hay o no vale. */
function esperaDelEntorno() {
  const crudo = process.env.SMOKE_ESPERA_ENTRE_LANDINGS_MS;
  if (crudo === undefined || String(crudo).trim() === "") return ESPERA_ENTRE_LANDINGS_MS;
  const ms = Number(crudo);
  return Number.isFinite(ms) && ms >= 0 ? ms : ESPERA_ENTRE_LANDINGS_MS;
}

/**
 * Se instala en CADA documento nuevo, antes de los scripts de la página.
 * Deja `window.__egoSmoke` con los errores, las excepciones y las altas.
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
  // engancha el manejador de submit. Así el arnés espera una condición real y
  // no un tiempo. Un handler de documento en fase de captura (Trinidad) se
  // refleja en <html data-form-bound="true">.
  const addOriginal = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (tipo, listener, opciones) {
    const resultado = addOriginal.call(this, tipo, listener, opciones);
    if (tipo === "submit" && listener) {
      try {
        if (this instanceof HTMLFormElement) {
          this.dataset.bound = "true";
        } else if (this === document && (opciones === true || (opciones && opciones.capture))) {
          document.documentElement.dataset.formBound = "true";
        }
      } catch (e) {
        // La marca es diagnóstico: si no se puede escribir, el arnés lo dirá.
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

/**
 * Crea el arnés. Recibe los ayudantes de ego-lite inyectados (`taskSpace`,
 * `listTaskSpaces`) para que el módulo siga siendo un módulo normal.
 */
export function crearArnes({
  taskSpace,
  listTaskSpaces,
  nombreEspacio = NOMBRE_ESPACIO,
  timeoutMs = 30_000,
  esperaEntreLandingsMs = esperaDelEntorno(),
} = {}) {
  /** @type {Map<string, {doc: string, errores: string[], excepciones: string[], peticiones: object[]}>} */
  const documentos = new Map();
  let task = null;
  let page = null;
  /** Landings abiertas en esta corrida: la primera no espera a nadie. */
  let aperturas = 0;
  /** Acción real de cada formulario, leída ANTES de pulsar (diagnóstico nativo). */
  const accionesFormulario = new Map();
  /** Formularios cuya marca de vinculación se observó de verdad. */
  const formulariosVinculados = new Set();

  async function abrirEspacio() {
    if (task && page) return { task, page };
    if (typeof taskSpace !== "function") throw new Error("ego-lite no está disponible: falta el ayudante taskSpace");
    const espacios = typeof listTaskSpaces === "function" ? await listTaskSpaces() : [];
    const propio = espacios.find((espacio) => espacio.name === nombreEspacio && espacio.ownership === "agent");
    try {
      task = propio ? await taskSpace(propio.id) : await taskSpace(nombreEspacio);
    } catch (error) {
      if (!String(textoDe(error)).includes("NAME_IN_USE")) throw error;
      // El nombre lo tiene un espacio que no es del agente: se usa otro nombre.
      task = await taskSpace(`${nombreEspacio} ${new Date().toISOString().slice(0, 16)}`);
    }
    const paginas = await task.pages();
    page = paginas[0] ?? (await task.newPage());
    await page.cdp("Page.addScriptToEvaluateOnNewDocument", { source: FUENTE_INICIAL });
    return { task, page };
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
          peticiones: estado.peticiones,
        }),
      );
    });
    if (buffer) documentos.set(buffer.doc, buffer);
  }

  async function acumularSinRomper() {    try {
      await acumular();
    } catch {
      // La página puede estar navegando o bloqueada: lo ya acumulado sigue valiendo.
    }
  }

  /**
   * Deja el origen de la landing como si fuera un visitante nuevo.
   *
   * `PixelManager` dispara el lead UNA vez por sesión de navegador
   * (`sessionStorage.lead_fired`). La pestaña del arnés es una sola y las dos
   * sedes de KP comparten origen, así que sin esto la segunda landing de la
   * misma clínica nunca convierte: falso rojo que además tapa un fallo real.
   * Se limpia sólo la sesión, no las cookies.
   */
  async function limpiarSesionDePrueba(url) {
    let origen;
    try {
      origen = new URL(url).origin;
    } catch {
      return;
    }
    try {
      await page.cdp("Storage.clearDataForOrigin", { origin: origen, storageTypes: "session_storage" });
      return;
    } catch {
      // Sin CDP se intenta desde la propia página.
    }
    try {
      await page.goto(origen + "/", { waitUntil: "domcontentloaded", timeout: timeoutMs });
      await page.evaluate(() => {
        try {
          sessionStorage.clear();
        } catch {
          /* nada que limpiar */
        }
      });
    } catch {
      // Si el origen no responde, se navega igual: el fallo saldrá por otro lado.
    }
  }

  /**
   * Abre la landing en la pestaña compartida y mide el código HTTP del
   * documento. Empieza una landing nueva: lo acumulado de la anterior se
   * descarta (si no, los errores y las altas de una landing se colarían en el
   * veredicto de la siguiente).
   */
  async function abrirLanding(url) {
    await abrirEspacio();
    // Ritmo, no reintento: la espera va ANTES de navegar, para que las altas no
    // salgan en ráfaga contra el límite por minuto de Sheets.
    if (aperturas > 0 && esperaEntreLandingsMs > 0) await pausa(esperaEntreLandingsMs);
    aperturas += 1;
    documentos.clear();
    await limpiarSesionDePrueba(url);
    const documentoAnterior = await page
      .evaluate(() => (window.__egoSmoke ? window.__egoSmoke.doc : null))
      .catch(() => null);
    await page.goto(url, { waitUntil: "load", timeout: timeoutMs });
    // El `load` de ego-lite puede volver con el documento anterior si la
    // navegación previa aún se estaba asentando. Interactuar entonces es la
    // carrera que producía el envío nativo: el formulario del documento nuevo
    // todavía no tenía manejador. Se exige un documento NUEVO y completo;
    // antes esta espera miraba `astro-island[ssr]`, que en estas landings no
    // existe (no hay islas), y el fallo se tragaba con `.catch(() => {})`.
    try {
      await page.waitForFunction(
        (anterior) => {
          const estado = window.__egoSmoke;
          return Boolean(estado) && estado.doc !== anterior && document.readyState === "complete";
        },
        documentoAnterior,
        { timeout: Math.min(timeoutMs, 25_000) },
      );
    } catch (error) {
      throw new Error(`la landing ${url} no terminó de cargar en un documento nuevo (${textoDe(error)})`);
    }
    // LandingLayout bloquea y devuelve el scroll durante 2,5 s tras `load`
    // (guarda anti auto-scroll de los WebView). Si el arnés rellena o pulsa en
    // esa ventana, el navegador devuelve la página arriba entre el scroll y el
    // clic: el clic cae donde el botón ya no está (o en otro control) y el POST
    // nunca sale. El guard deja `scroll-behavior` inline en `auto` mientras
    // dura; esperar a que lo suelte es la señal real, no un sleep fijo.
    try {
      await page.waitForFunction(
        () => document.documentElement.style.scrollBehavior !== "auto",
        undefined,
        { timeout: Math.min(timeoutMs, 20_000) },
      );
    } catch (error) {
      throw new Error(`la landing ${url} no soltó el bloqueo de scroll de la carga (${textoDe(error)})`);
    }
    const status = await page.evaluate(() => {
      const navegacion = performance.getEntriesByType("navigation")[0];
      return navegacion && typeof navegacion.responseStatus === "number" ? navegacion.responseStatus : 0;
    });
    await acumular();
    return { status, url: await page.url() };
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
   * Deja el formulario listo ANTES de rellenar o pulsar.
   *
   * Con `client:visible` la isla no hidrata hasta que entra en el viewport, así
   * que primero se lleva el formulario a la vista y sólo después se espera. El
   * orden inverso (esperar y luego rellenar) era la carrera: la espera se
   * agotaba sin que la isla llegara a verse.
   *
   * La espera mira SÓLO la isla que contiene este formulario, no todas las de
   * la página: una isla decorativa bajo el pliegue no puede tumbar el paso. Si
   * no hidrata, se dice con su causa y su tope; nunca se sigue a ciegas.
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
      // Sin scroll, la espera de hidratación sigue siendo la misma.
    }
    const tope = Math.min(timeoutMs, TOPE_VINCULACION_MS);
    try {
      // Condición real: la marca que deja el propio script al engancharse.
      // Se lleva el formulario a la vista ANTES, para que una isla
      // `client:visible` pueda hidratar y dejar su marca.
      await page.waitForFunction(
        (sel) => {
          const form = document.querySelector(sel);
          if (!form) return false;
          if (form.dataset.bound === "true" || form.dataset.sanchezBound === "1") return true;
          // Componentes que enganchan en captura a nivel de documento (Trinidad)
          // dejan la marca en <html>; el formulario no la lleva propia.
          return document.documentElement.dataset.formBound === "true";
        },
        formulario,
        { timeout: tope },
      );
    } catch (error) {
      throw new Error(
        `el formulario ${formulario} nunca se vinculó su JavaScript en ${Math.round(tope / 1000)} s (${textoDe(error)})`,
      );
    }
    formulariosVinculados.add(formulario);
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
          await page.click(campo.sel, { timeout: 5_000 });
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

  /** URL actual, tolerante a que la pestaña esté navegando. */
  async function urlActual() {
    try {
      return await page.url();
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
      await page.mouse.click(punto.x, punto.y, { label: etiqueta });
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

  async function contarAltas() {
    return page.evaluate(() => (window.__egoSmoke ? window.__egoSmoke.peticiones.length : 0));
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
   * Lo que la página sabe cuando un envío no llega a su destino: las altas de
   * ESTE documento con su respuesta y el mensaje que el formulario muestra al
   * usuario. Es la evidencia del rojo, no una suposición.
   */
  async function evidenciaDeLaPagina(formulario) {
    try {
      return await page.evaluate((sel) => {
        const estado = window.__egoSmoke || {};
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
        return {
          alerta: alertas.join(" · "),
          envioNativo,
          peticiones: (estado.peticiones || []).map((peticion) => ({
            metodo: peticion.metodo,
            url: peticion.url,
            status: peticion.status,
            cuerpo: peticion.cuerpo,
          })),
        };
      }, formulario);
    } catch {
      return null;
    }
  }

  /**
   * Pulsa enviar con la respuesta retenida, así el botón se puede observar en
   * vuelo. Devuelve el estado del botón y cuántas altas se han abierto.
   */
  async function enviar(formulario, botonDeclarado) {
    const accion = await prepararFormulario(formulario);
    const boton = selectorBoton(formulario, botonDeclarado);
    await esperarBotonDeEnvio(boton);
    const urlAntes = await urlActual();
    await page.evaluate(() => {
      if (window.__egoSmoke) window.__egoSmoke.retencion = { activa: true, usada: false, soltar: null };
    });
    await pulsarBoton(boton, "pulsar enviar");
    try {
      await page.waitForFunction(() => (window.__egoSmoke ? window.__egoSmoke.peticiones.length : 0) > 0, undefined, {
        timeout: Math.min(timeoutMs, 25_000),
      });
      await page.waitForFunction(
        () => window.__egoSmoke && window.__egoSmoke.peticiones.some((peticion) => peticion.status !== 0),
        undefined,
        { timeout: Math.min(timeoutMs, 25_000) },
      );
    } catch (error) {
      const evidencia = await evidenciaDeLaPagina(formulario);
      const urlFinal = await urlActual();
      const accionGuardada = accion?.accion ?? accionesFormulario.get(formulario)?.accion;
      const nativo = esEnvioNativo({
        urlFinal,
        envioNativo: evidencia?.envioNativo,
        accionFormulario: accionGuardada,
      });
      const navego = !coincideAccion(urlFinal, urlAntes);
      const causa = nativo
        ? `el formulario hizo el envío nativo: la isla no había hidratado (el clic llegó antes de que el manejador estuviera listo) y el navegador siguió la acción ${urlFinal}`
        : navego
          ? `no salió ninguna petición a /api/lead: la página navegó de ${urlAntes} a ${urlFinal} sin POST`
          : "no salió ninguna petición a /api/lead: no hubo POST ni navegación, el clic no llegó al botón";
      const alaVista = evidencia?.alerta ? `; la página muestra: «${evidencia.alerta}»` : "";
      const errores = capturarErrores().consola.filter(Boolean).slice(-3).join(" · ");
      const pistas = [
        `acción guardada del formulario: ${accionGuardada ?? "(sin acción)"}`,
        `marca de vinculación del formulario: ${formulariosVinculados.has(formulario) ? "sí" : "no"}`,
      ];
      if (errores) pistas.push(`errores de consola: ${errores}`);
      throw new Error(
        `el formulario ${formulario} no llegó a enviar a /api/lead (${textoDe(error)}): ${causa}${alaVista}; ${pistas.join("; ")}`,
      );
    }
    const estado = await estadoBoton(boton);
    const altas = await contarAltas();
    await acumular();
    return { boton: estado, altas };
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
    if (caja) await page.mouse.click(caja.x, caja.y, { label: "segundo clic en enviar" });
    await page.evaluate((sel) => {
      const elemento = document.querySelector(sel);
      if (!elemento) return;
      const formulario = elemento.closest("form") ?? elemento;
      formulario.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
    }, boton);
    await page.waitForTimeout(300);
    return { altas: await contarAltas() };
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
   * No se usa `page.waitForURL`: en ego lite (0.6.4.28) esa espera NO ve la
   * navegación que dispara el propio script de la página (`window.location.href`
   * tras el fetch) y agota el tiempo con la URL vieja. Se sondea `page.url()`,
   * que sí la ve en cuanto el documento nuevo queda comprometido.
   *
   * Si el destino no llega, el rojo NO se queda en «la URL final fue …»: se
   * recoge lo que la página tiene (la respuesta de /api/lead, el mensaje que
   * enseña el formulario y si hubo un envío nativo) y se nombra la causa. El
   * destino se sigue exigiendo igual (sigue siendo rojo); lo que cambia es que
   * el rojo se puede leer.
   */
  async function esperarRedirect(espera, { timeout = Math.min(timeoutMs, 20_000), formulario } = {}) {
    const urlInicio = await page.url();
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
        ultima = await page.url();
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
    // llegó, así que se explica con la evidencia de la página.
    const evidencia = formulario ? await evidenciaDeLaPagina(formulario) : null;
    // El POST puede haber ocurrido en el documento anterior (la landing) y la
    // página haber navegado ya a /gracias: la evidencia de ESTE documento sale
    // vacía. Se suman las altas acumuladas de todos los documentos del
    // recorrido, que es donde vive el POST real.
    const peticionesVistas = [...peticiones(), ...(evidencia?.peticiones ?? [])];
    const errores = capturarErrores().consola.filter(Boolean).slice(-3);
    throw new Error(
      explicarFalloDeDestino({
        espera,
        urlFinal: ultima,
        urlInicial: urlInicio,
        peticiones: peticionesVistas,
        alerta: evidencia?.alerta,
        envioNativo: evidencia?.envioNativo,
        accionFormulario: formulario ? accionesFormulario.get(formulario)?.accion : undefined,
        vinculado: formulario ? formulariosVinculados.has(formulario) : undefined,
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

  /** Altas a /api/lead vistas en todos los documentos del recorrido. */
  function peticiones() {
    const todas = [];
    for (const buffer of documentos.values()) todas.push(...buffer.peticiones);
    return todas;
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

  async function cerrar() {
    if (!task) return;
    try {
      await task.finish({ keep: [] });
    } catch {
      // El espacio se cierra al terminar el proceso de todas formas.
    }
    task = null;
    page = null;
  }

  return {
    abrirLanding,
    rellenar,
    avanzar,
    fijarValor,
    mensajeError,
    urlActual,
    enviar,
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
