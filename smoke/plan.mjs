/**
 * Lógica determinista del smoke: resolución de bases, destino esperado,
 * veredicto por landing, resumen y código de salida. Sin navegador y sin ego-lite
 * aquí dentro: eso vive en `arnes.mjs`, y así esto se puede probar con vitest.
 */
import { compruebaColumnas } from "./hoja.mjs";
import { MARCADOR_TELEFONO, pasosDe } from "./landings.config.mjs";
import { evaluarClicWhatsApp } from "./whatsapp.mjs";

export const BASE_LOCAL = "http://localhost:4321";

/**
 * ¿Esta landing es opcional DE VERDAD?
 *
 * «Opcional» no es un adjetivo libre: deja la landing fuera del recorrido por
 * defecto y deja su rojo fuera del código de salida, así que una entrada
 * opcional tiene que llevar su razón escrita y verdadera en `razonOpcional`
 * (campaña pausada, landing fuera de uso). Sin esa razón cuenta como
 * OBLIGATORIA: es el lado prudente, y así una campaña viva no se queda jamás
 * sin frenar el despliegue por un descuido de configuración.
 */
export function esOpcional(landing) {
  if (landing?.opcional !== true) return false;
  return typeof landing.razonOpcional === "string" && landing.razonOpcional.trim().length > 0;
}

/**
 * Resuelve qué landings se recorren y contra qué base.
 *
 * - sin argumentos: todas las obligatorias, contra el host de producción de su clínica.
 * - `--local`: todas contra `http://localhost:4321` (el `npm run dev:<clínica>` ya corriendo).
 * - `--url-<clave>=<base>`: sólo esa landing; gana sobre `--local`.
 * - `--opcionales`: añade las landings marcadas `opcional` (hoy, ninguna: exigen
 *   su razón escrita en `razonOpcional`, ver `esOpcional`).
 * - un argumento suelto filtra por clave o por clínica (`kp-dental`, `goi-estetica`).
 *
 * Devuelve `{ seleccion: [{ landing, base }], errores }`. Un argumento que no
 * existe es un error explícito: nunca una lista vacía que parezca un aprobado.
 */
export function resolverBases(landings, argv) {
  const errores = [];
  const overrides = new Map();
  const filtros = [];
  let local = false;
  let conOpcionales = false;
  const claves = landings.map((landing) => landing.clave).join(", ");

  for (const token of argv) {
    if (token === "--local") {
      local = true;
      continue;
    }
    if (token === "--opcionales") {
      conOpcionales = true;
      continue;
    }
    if (token.startsWith("--url-")) {
      const separador = token.indexOf("=");
      const clave = separador === -1 ? token.slice("--url-".length) : token.slice("--url-".length, separador);
      const base = separador === -1 ? "" : token.slice(separador + 1);
      if (!clave || !base) {
        errores.push(`argumento inválido: ${token} (forma: --url-<clave>=<base>)`);
        continue;
      }
      if (!landings.some((landing) => landing.clave === clave)) {
        errores.push(`--url-${clave}: no existe esa landing (claves: ${claves})`);
        continue;
      }
      overrides.set(clave, base.replace(/\/+$/, ""));
      continue;
    }
    if (token.startsWith("-")) {
      errores.push(`argumento desconocido: ${token}`);
      continue;
    }
    filtros.push(token);
  }

  for (const filtro of filtros) {
    const existe = landings.some((landing) => landing.clave === filtro || landing.clinica === filtro);
    if (!existe) errores.push(`landing desconocida: ${filtro} (claves: ${claves})`);
  }

  const seleccion = landings
    .filter((landing) => {
      const nombrada = filtros.includes(landing.clave) || filtros.includes(landing.clinica);
      if (filtros.length > 0) return nombrada;
      return conOpcionales || !esOpcional(landing);
    })
    .map((landing) => ({
      landing,
      base: overrides.get(landing.clave) ?? (local ? BASE_LOCAL : landing.host),
    }));

  return { seleccion, errores };
}

/**
 * Pasos de una VARIANTE: los mismos que la landing, con los campos y el destino
 * que la variante declara.
 *
 * - `variante.pasos`: recorrido COMPLETO declarado paso a paso (asistentes
 *   multipaso). Cada paso dice qué selector debe estar visible (`formulario`),
 *   qué se rellena (`campos`), cómo se avanza (`siguiente`, opcional) y cuál es
 *   el envío real (`enviar: true`, con su `boton` si no es un submit del
 *   formulario). El destino final lo declara `variante.espera` y lo hereda el
 *   último paso. Sustituye por completo a los pasos derivados: si una variante
 *   declara `pasos`, no se mezclan los dos modelos.
 * - `variante.campos` sustituye los campos del primer paso.
 * - `variante.continuacion.campos` sustituye los del segundo (si la landing lo
 *   tiene).
 * - `variante.espera` decide el destino del ÚLTIMO paso: una ruta concreta, o
 *   `null` cuando la variante no exige destino (un spam que navega a cualquier
 *   sitio, una variante que se queda en la landing).
 *
 * Los pasos derivados son envíos (el modelo antiguo: un paso = un POST), así
 * que se marcan `enviar: true`; los de `variante.pasos` sólo si lo declaran.
 */
export function pasosDeVariante(landing, variante) {
  if (Array.isArray(variante?.pasos)) {
    const pasos = variante.pasos.map((paso) => ({ ...paso }));
    if (pasos.length === 0) throw new Error(`la variante «${variante?.nombre ?? "(sin nombre)"}» declara 0 pasos`);
    const ultimo = pasos[pasos.length - 1];
    // `espera: null` también es una declaración explícita (no se exige destino).
    if (ultimo.espera === undefined) ultimo.espera = variante.espera ?? null;
    return pasos;
  }
  const pasos = pasosDe(landing);
  return pasos.map((paso, indice) => {
    const ultimo = indice === pasos.length - 1;
    const campos = (indice === 0 ? variante?.campos : variante?.continuacion?.campos) ?? paso.campos;
    const espera = ultimo ? (variante?.espera ?? null) : paso.espera;
    return { ...paso, campos, espera, enviar: true };
  });
}

/**
 * Sustituye `{{TELEFONO}}` por el teléfono de ESTA corrida.
 *
 * El teléfono es único por ejecución (misma forma que un móvil español) para
 * que la fila de la hoja se pueda identificar sin confundirla con la de una
 * corrida anterior; la configuración original no se toca.
 */
export function sustituirTelefono(campos, telefono) {
  return (campos ?? []).map((campo) =>
    campo.valor === "{{TELEFONO}}" ? { ...campo, valor: telefono } : { ...campo },
  );
}

/**
 * Un teléfono de prueba por cada envío de la corrida: el del camino feliz y
 * uno por variante.
 *
 * Es obligatorio que cada variante tenga el suyo: la comprobación de «esta
 * variante NO debe escribir fila» busca ESE teléfono en la hoja, y con un
 * teléfono compartido encontraría la fila que escribió otra variante (falso
 * rojo) o daría por buena la fila de otro envío (falso verde).
 */
export function telefonosDeCorrida(landings, semilla) {
  const base = Number.isFinite(semilla) ? Math.abs(Math.trunc(semilla)) % 1_000_000 : 0;
  let contador = 0;
  const siguiente = () => {
    const telefono = `600${String((base + contador) % 1_000_000).padStart(6, "0")}`;
    contador += 1;
    return telefono;
  };
  const mapa = {};
  for (const landing of landings) {
    const variantes = {};
    const feliz = siguiente();
    for (const variante of landing.variantes ?? []) variantes[variante.nombre] = siguiente();
    mapa[landing.clave] = { base: feliz, variantes };
  }
  return mapa;
}

/** ¿La base es un servidor de desarrollo local? */
export function esBaseLocal(base) {
  try {
    const { hostname } = new URL(String(base));
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
  } catch {
    return false;
  }
}

/**
 * ¿La URL final es el destino declarado?
 *
 * Se compara la ruta (sin barra final: `/gracias-cordoba/` y
 * `/gracias-cordoba` son la misma página) y los parámetros declarados, que
 * tienen que estar todos. Un parámetro declarado sin valor (`/preguntas?lead_id=`)
 * exige que el parámetro exista, con cualquier valor; las claves extra que
 * añade la red (utm, fbclid…) no estorban.
 */
export function coincideEspera(urlFinal, espera) {
  const base = "http://smoke.invalid";
  let final;
  let esperado;
  try {
    final = new URL(String(urlFinal), base);
    esperado = new URL(String(espera), base);
  } catch {
    return false;
  }
  const ruta = (ruta) => ruta.replace(/\/+$/, "") || "/";
  if (ruta(final.pathname) !== ruta(esperado.pathname)) return false;
  for (const [clave, valor] of esperado.searchParams) {
    if (!final.searchParams.has(clave)) return false;
    if (valor !== "" && final.searchParams.get(clave) !== valor) return false;
  }
  return true;
}

/** Peticiones al endpoint de altas (las únicas que cuentan para el veredicto). */
export function postsDeAlta(peticiones) {
  return (peticiones ?? []).filter(
    (peticion) => String(peticion.metodo ?? "").toUpperCase() === "POST" && /\/api\/lead\b/.test(String(peticion.url ?? "")),
  );
}

/** El cuerpo de una respuesta en una línea, sin cortar lo que importa. */
export function cuerpoEnUnaLinea(cuerpo, limite = 300) {
  if (cuerpo === null || cuerpo === undefined) return "";
  const texto = typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo);
  if (!texto) return "";
  return texto.length > limite ? `${texto.slice(0, limite)}…` : texto;
}

/** `lead_id` del cuerpo de una respuesta, si lo trae. */
export function leadIdDe(peticion) {
  const id = peticion?.cuerpo?.lead_id;
  return typeof id === "string" && id.length > 0 ? id : null;
}

/**
 * Qué contestó el POST a /api/lead: estado, cuerpo y `lead_id`.
 *
 * Es el corazón del cambio: el POST se observa en la red, así que el veredicto
 * puede decir QUÉ respondió el servidor en vez de deducirlo de la URL final y
 * del píxel. Y una petición que no llegó a ningún servidor (puerto cerrado, red
 * cortada) se nombra como tal, no como «no salió ninguna petición».
 *
 * Devuelve "" cuando el alta fue correcta (200 con `ok`), que es lo que no es
 * una causa de rojo.
 */
export function describirAlta(peticion) {
  const status = Number(peticion?.status ?? 0);
  const cuerpo = peticion?.cuerpo;
  const id = leadIdDe(peticion);
  const conId = id ? `, lead_id ${id}` : "";
  if (status === 0) {
    const motivo = String(peticion?.fallo ?? "").trim();
    return `la petición POST a /api/lead no obtuvo respuesta del servidor${motivo ? `: ${motivo}` : ""}`;
  }
  const cuerpoTexto = cuerpoEnUnaLinea(cuerpo);
  const conCuerpo = cuerpoTexto ? ` con ${cuerpoTexto}` : " sin cuerpo";
  if (status !== 200) return `el POST a /api/lead respondió ${status}${conCuerpo}${conId}`;
  if (cuerpo && cuerpo.ok === false) return `el POST a /api/lead respondió 200 con ok:false${conCuerpo}${conId}`;
  return "";
}

/**
 * ¿La URL final es la acción del formulario?
 *
 * Es la firma del envío nativo cuando el formulario usa `method="post"` y
 * `action="/api/lead"`: el navegador no deja los campos en la query, así que
 * buscar los nombres de los inputs en la URL no sirve. La navegación acaba en
 * la acción y no pasó por `fetch`, que es justo lo que hay que nombrar.
 */
export function coincideAccion(urlFinal, accionFormulario) {
  if (!accionFormulario) return false;
  const base = "http://smoke.invalid";
  try {
    const final = new URL(String(urlFinal), base);
    const accion = new URL(String(accionFormulario), base);
    const ruta = (ruta) => ruta.replace(/\/+$/, "") || "/";
    return ruta(final.pathname) === ruta(accion.pathname);
  } catch {
    return false;
  }
}

/**
 * ¿El envío fue el nativo del navegador, sin manejador?
 *
 * Hay dos firmas y las dos cuentan: los campos viajan en la URL (GET) o la URL
 * final es la acción del formulario (POST). La segunda es la que faltaba: un
 * POST nativo a /api/lead no deja query, así que el diagnóstico se quedaba en
 * un genérico «no salió ninguna petición» y había que adivinar la causa.
 */
export function esEnvioNativo({ urlFinal, envioNativo = false, accionFormulario } = {}) {
  if (envioNativo) return true;
  return coincideAccion(urlFinal, accionFormulario);
}

/**
 * Causa de un destino que no llega, con la evidencia que la página SÍ tiene.
 *
 * `esperarRedirect` sólo sabía decir «la URL final fue …», y con eso un POST
 * rechazado (400/502) y una página que no navegó parecían lo mismo: un fallo
 * del arnés. La comprobación NO se relaja —el destino se sigue exigiendo—; lo
 * que cambia es que el rojo nombra lo que pasó y con qué respuesta.
 *
 * `envioNativo` es la firma de un envío del navegador sin manejador: los campos
 * viajan en la URL (GET) o la página acabó en la acción del formulario (POST).
 * `accionFormulario` es la acción real leída antes de pulsar; sin ella, un POST
 * nativo no se puede distinguir de «no salió ninguna petición».
 *
 * `estadoFormulario` es la línea con las señales observadas del formulario (isla
 * hidratada, manejador propio, marca de página como diagnóstico) y `faltan` son
 * las señales que no estaban. Se nombran para saber qué falló; y si no falta
 * ninguna, se dice que el rojo NO es de vinculación en vez de repetir una marca
 * de página que el clic nunca confirmó.
 */
export function explicarFalloDeDestino({
  espera,
  urlFinal,
  urlInicial,
  peticiones,
  alerta,
  envioNativo = false,
  accionFormulario,
  estadoFormulario,
  faltan,
  errores,
} = {}) {
  const final = String(urlFinal ?? "(sin URL)");
  const inicio = urlInicial ? String(urlInicial) : null;
  const partes = [];
  const posts = postsDeAlta(peticiones ?? []);
  const nativo = esEnvioNativo({ urlFinal: final, envioNativo, accionFormulario });
  const navego = inicio ? !coincideAccion(final, inicio) : false;

  if (nativo) {
    partes.push(`el formulario hizo el envío nativo: el manejador no cortó el submit y el navegador siguió la acción ${accionFormulario ?? final}`);
  }
  if (posts.length === 0) {
    if (!nativo) {
      if (navego) {
        partes.push(
          `no salió ninguna petición a /api/lead desde este formulario y la página navegó de ${inicio} a ${final} sin pasar por el formulario`,
        );
      } else {
        partes.push(
          "no salió ninguna petición a /api/lead desde este formulario: no hubo POST ni navegación, el clic no llegó al botón",
        );
      }
    }
  } else {
    const ultimo = posts[posts.length - 1];
    const status = Number(ultimo.status ?? 0);
    const cuerpo = ultimo.cuerpo;
    const detalle = describirAlta(ultimo);
    if (status === 0) {
      // La petición salió y no hubo respuesta: es un rojo distinto de «no salió
      // ninguna petición» y se nombra con el motivo de la red.
      partes.push(detalle || "la petición POST a /api/lead no obtuvo respuesta del servidor");
    } else if (status !== 200 || (cuerpo && cuerpo.ok === false)) {
      partes.push(detalle);
    } else if (typeof cuerpo?.redirect === "string" && cuerpo.redirect && !coincideEspera(cuerpo.redirect, espera)) {
      const traeId = leadIdDe(ultimo) !== null;
      partes.push(
        `el servidor pidió navegar a ${cuerpo.redirect}, que no es el destino declarado${traeId ? "" : " y no trajo lead_id: el alta no se guardó (fallback del backend)"}`,
      );
    } else {
      const id = leadIdDe(ultimo);
      partes.push(
        `el alta se envió y el servidor respondió ok${id ? ` (lead_id ${id})` : ""}, pero la página no navegó`,
      );
    }
  }

  const aLaVista = String(alerta ?? "").trim();
  if (aLaVista) partes.push(`la página muestra: «${aLaVista}»`);
  if (accionFormulario) partes.push(`acción guardada del formulario: ${accionFormulario}`);
  if (estadoFormulario) partes.push(`estado del formulario: ${estadoFormulario}`);
  if ((faltan ?? []).length > 0) partes.push(`señal que faltó: ${faltan.join(" y ")}`);
  else if (estadoFormulario) {
    partes.push(
      "las dos señales del formulario (isla hidratada y manejador propio) estaban puestas: el rojo no es de vinculación",
    );
  }
  const erroresTexto = (errores ?? []).filter(Boolean).slice(0, 3).join(" · ");
  if (erroresTexto) partes.push(`errores de consola: ${erroresTexto}`);

  // Las DOS rutas, nombradas: la que el flujo declara y la que la landing
  // alcanzó. «La URL final no es la esperada» obligaba a abrir el config para
  // saber qué se esperaba.
  return `el flujo declara ${espera} y la landing llevó a ${final}: ${partes.join("; ")}`;
}

/** Nombre que el propio selector declara (`… input[name="cupon"]`), o null. */
export function nombreDelSelector(sel) {
  const encontrado = /\[name\s*=\s*["']([^"']+)["']\]/.exec(String(sel ?? ""));
  return encontrado ? encontrado[1] : null;
}

/**
 * Lo que la entrada DECLARA de un formulario frente a lo que el formulario ES,
 * en las dos direcciones.
 *
 * Es el otro lado del respaldo de existencia: una entrada puede declarar un
 * campo que la landing ya no tiene, y la landing puede ganar un campo que nadie
 * declaró, con el smoke en verde en los dos casos. La causa se nombra con lo que
 * hace falta para arreglarla sin abrir el navegador.
 *
 * - `declarados`: los campos del formulario, ya resueltos en la página
 *   (`{ sel, name, existe, accion?, exige? }`). Los que se escriben a ciegas
 *   (`accion: "fijar"`, el honeypot) no son datos del paciente: ni se exigen ni
 *   cuentan como sobrantes. `exige: false` marca lo que la entrada declara en
 *   otro paso o variante (`email-vacio` deja el email sin rellenar a propósito):
 *   cuenta como declarado, pero este paso no lo exige.
 * - `presentes`: nombres de los campos de DATO visibles del formulario.
 * - `todos`: todos los nombres del formulario, ocultos incluidos. Un ignorado
 *   declarado se busca aquí, porque puede vivir en un contenedor oculto.
 * - `integrados`: `[{ name, razon }]` de la entrada: lo que no es del paciente y
 *   aun así está en el formulario. Sin razón escrita no vale, y si desaparece
 *   también es rojo (una entrada que ignora algo que ya no existe miente).
 *
 * Devuelve las causas; vacío es verde.
 */
export function compruebaCampos({ formulario = "", declarados = [], presentes = [], todos, integrados = [] } = {}) {
  const causas = [];
  const nombresDelFormulario = new Set(todos ?? presentes);
  const declaradosNombres = new Set();
  const aCiegas = new Set();
  for (const campo of declarados ?? []) {
    const nombre = campo?.name ?? nombreDelSelector(campo?.sel);
    if (campo?.accion === "fijar") {
      if (nombre) aCiegas.add(nombre);
      continue;
    }
    if (nombre) declaradosNombres.add(nombre);
    if (campo?.exige !== false && campo?.existe === false) {
      const cual = nombre ? `name "${nombre}"` : "sin name en el selector";
      causas.push(`el campo declarado ${campo.sel} (${cual}) no está en el formulario ${formulario}`);
    }
  }
  const ignorados = new Set();
  for (const integrado of integrados ?? []) {
    const nombre = String(integrado?.name ?? "").trim();
    const razon = String(integrado?.razon ?? "").trim();
    if (!nombre) {
      causas.push(`un campo de «integrados» no declara name en ${formulario}`);
      continue;
    }
    ignorados.add(nombre);
    if (!razon) {
      causas.push(`el campo ignorado "${nombre}" no declara su razón en ${formulario}`);
    }
    if (!nombresDelFormulario.has(nombre)) {
      causas.push(
        `el campo ignorado "${nombre}" ya no está en el formulario ${formulario} (la entrada lo ignora porque ${razon || "no lo dice"}): quítalo de «integrados»`,
      );
    }
  }
  for (const nombre of new Set(presentes)) {
    if (declaradosNombres.has(nombre) || aCiegas.has(nombre) || ignorados.has(nombre)) continue;
    causas.push(
      `sobra el campo name "${nombre}" en el formulario ${formulario}: está en la página y no lo declara la entrada (campos o integrados)`,
    );
  }
  return causas;
}

/**
 * ¿El backend resolvió el alta en memoria? (`mock: true`, con SHEETS_MOCK=1 o en
 * desarrollo sin credenciales). Entonces NADA llegó a la hoja y la fila no se
 * puede verificar: no es un rojo de la landing.
 */
export function altaEnMemoria(peticiones) {
  return postsDeAlta(peticiones).some((peticion) => peticion.cuerpo?.mock === true);
}

/**
 * ¿Hay motivo para NO leer la hoja en este resultado?
 *
 * `null` significa «hay que leerla». La regla es la evidencia, no el ánimo: una
 * alta que respondió con `lead_id` dejó fila escrita, así que se busca aunque el
 * recorrido fallara después (así se reportaron como «no llegó a la hoja» las
 * filas 107-110 de KP el 2026-12-08, que sí estaban). Sólo se deja de leer
 * cuando no hay nada que buscar: el alta se resolvió en memoria (mock) o el
 * recorrido se cortó antes de enviar.
 */
export function motivoSinLecturaDeHoja({ observacion, leadId } = {}) {
  if (altaEnMemoria(observacion?.peticiones)) {
    return "el backend resolvió el alta en memoria (mock): nada llegó a la hoja";
  }
  if (observacion?.fallo && !leadId) return "el recorrido no llegó a enviar";
  return null;
}

/**
 * Veredicto de una landing. Verde sólo si se cumplen TODAS las condiciones
 * obligatorias: HTTP 200, destino esperado, cero errores de consola y de página,
 * un POST por paso con `lead_id`, y la fila en la hoja cuando hay credenciales.
 *
 * `hoja` (opcional, lo resuelve `run.mjs` en Node) es
 * `{ estado: "encontrada" | "corrida" | "ausente" | "no-verificable", fila?, motivo? }`.
 */
/**
 * Campos que el recorrido deja escritos: los de la landing y, encima, los de la
 * variante (mismo `sel` = la variante manda). De aquí salen las columnas que la
 * fila tiene que respetar.
 */
export function camposEsperados(landing, variante, telefono) {
  // La variante REEMPLAZA los campos del alta, no los suma: así escribe
  // `email-vacio` (declara nombre y teléfono y deja el email fuera, para que la
  // hoja lo reciba vacío). Sumarlos aquí hacía que el smoke exigiera un email
  // que la variante vacía a propósito.
  const declarados = variante?.campos?.length ? variante.campos : (landing?.campos ?? []);
  const porSelector = new Map();
  for (const campo of declarados) {
    if (campo?.sel) porSelector.set(campo.sel, campo);
  }
  // El teléfono de prueba se escribe con un marcador que la corrida sustituye
  // por un móvil único: sin sustituirlo aquí, la columna se comparaba contra
  // «{{TELEFONO}}» y todo salía rojo por un valor que nunca existió.
  return [...porSelector.values()].map((campo) =>
    telefono && campo.valor === MARCADOR_TELEFONO ? { ...campo, valor: telefono } : campo,
  );
}

/**
 * La fila de prueba cuando el recorrido se cortó DESPUÉS del alta.
 *
 * Un fallo en el paso 2 no borra lo que ya pasó: el POST del paso 1 guardó la
 * fila y su `lead_id`. Decir «no llegó a la hoja» era falso —así se reportaron
 * las filas 107-110 de KP el 2026-12-08, que estaban escritas—. Se anota la fila
 * y su ocultado SIN tocar el veredicto: el fallo ya es rojo, y las columnas de
 * una fila a medio escribir no se juzgan (la completaba el paso que se cayó).
 */
function notasDeLaFilaTrasElFallo(landing, hoja, notas) {
  if (hoja?.estado === "encontrada") {
    notas.push(`fila ${hoja.fila} en la hoja «${landing.hoja.tab}» (el recorrido se cortó después del alta)`);
    causasDeOcultado(hoja, notas);
  } else if (hoja?.estado === "corrida") {
    notas.push(`la fila ${hoja.fila} de la hoja «${landing.hoja.tab}» está corrida: ${hoja.motivo ?? "sin motivo"}`);
  } else if (hoja?.estado === "no-verificable") {
    notas.push(`fila no verificable en la hoja «${landing.hoja.tab}»: ${hoja.motivo ?? "sin credenciales"}`);
  }
  // `ausente` con un fallo no se anota: sin el recorrido completo la falta de
  // fila puede ser del propio corte y no hay un rojo nuevo que contar.
}

/**
 * La fila de prueba se ocultó, ¿o no?
 *
 * `estadoDeHoja` (run.mjs) intenta ocultarla en cuanto la encuentra y deja el
 * resultado en `hoja.ocultado`. Un ocultado fallido NO es una causa: el veredicto
 * de la landing no depende de tapar la fila de prueba. Queda como nota, para que
 * quien lea la corrida sepa que esa fila sigue a la vista de la clínica.
 */
function causasDeOcultado(hoja, notas) {
  if (hoja?.ocultado?.estado === "oculta") {
    notas.push("fila oculta en cuanto se escribió (la clínica no la ve; la limpieza la borra)");
  } else if (hoja?.ocultado) {
    notas.push(
      `la fila ${hoja.fila} no se pudo ocultar (${hoja.ocultado.motivo ?? "sin motivo"}): se verifica igual`,
    );
  }
  // Ocultar nunca añade una causa al veredicto.
  return [];
}

/**
 * La fila existe: ¿cada campo cayó en su columna? Una fila corrida también
 * existe, así que comprobar solo la existencia deja pasar un alta que el
 * paciente no puede completar después (el caso de Lahera: 404 en el paso 2).
 */
/**
 * Un botón sin declarar no puede pasar inadvertido.
 *
 * El smoke sólo pulsa el botón que la entrada nombra; si la página tiene otros
 * `[data-wa]` —o si la entrada dice que no hay ninguno y sí lo hay— el recorrido
 * no lo ve. Se contrasta lo DECLARADO (una entrada o `null` con su razón) con
 * lo que la página tiene de verdad.
 */
function causasDeBotonesWhatsApp(landing, botones) {
  const causas = [];
  const vistos = botones.map((boton) => {
    const sitio = String(boton?.sitio ?? "").trim();
    const id = String(boton?.id ?? "").trim();
    return `[data-wa="${sitio}"]${id ? ` #${id}` : ""}`;
  });
  const donde = vistos.length > 0 ? vistos.join(", ") : "(ninguno)";
  if (landing.whatsapp === null) {
    if (botones.length > 0) {
      const razon = String(landing.razonSinWhatsapp ?? "sin razón declarada").trim();
      causas.push(
        `la landing declara whatsapp: null (${razon}) y la página tiene ${botones.length} botón(es) [data-wa]: ${donde}`,
      );
    }
    return causas;
  }
  if (botones.length === 0) {
    causas.push(
      `la landing declara el botón de WhatsApp ${landing.whatsapp?.selector ?? "(sin selector)"} y la página no tiene ningún [data-wa]`,
    );
  }
  return causas;
}

function causasDeColumnas(landing, variante, hoja, telefono) {
  // Solo las landings del ESTÁNDAR (una `LEADS` de 34 columnas) declaran la
  // columna de cada campo. Las que aún tienen pestañas de la clínica y se van a
  // migrar no se adaptan: se comprueba la fila, no la columna.
  if (landing?.estandar !== true) return [];
  return compruebaColumnas({
    cabecera: hoja?.cabecera,
    valores: hoja?.valores,
    campos: camposEsperados(landing, variante, telefono),
  });
}

export function evaluarLanding(landing, observacion, { hoja, local = false, telefono, whatsapp } = {}) {
  const causas = [];
  const notas = [];
  const pasos = pasosDe(landing);

  if (observacion?.fallo) {
    notasDeLaFilaTrasElFallo(landing, hoja, notas);
    return {
      estado: "rojo",
      causas: [String(observacion.fallo)],
      notas,
      opcional: esOpcional(landing),
    };
  }

  const status = Number(observacion?.status ?? 0);
  if (status !== 200) {
    causas.push(status > 0 ? `HTTP ${status} en ${landing.ruta}` : `sin código HTTP en ${landing.ruta}`);
  }

  if (!coincideEspera(observacion?.urlFinal, landing.espera)) {
    causas.push(
      `el flujo declara ${landing.espera} y la landing llevó a ${observacion?.urlFinal ?? "(sin URL)"}`,
    );
  }

  for (const mensaje of observacion?.errores ?? []) {
    causas.push(`error de consola: ${mensaje}`);
  }
  for (const mensaje of observacion?.excepciones ?? []) {
    causas.push(`excepción en la página: ${mensaje}`);
  }

  // La declaración de WhatsApp se contrasta con los `[data-wa]` que hay de
  // verdad en la página al abrirla. Sólo se juzga si el recorrido lo midió: una
  // observación sintética no convierte una ausencia de medición en un rojo.
  if (Object.prototype.hasOwnProperty.call(observacion ?? {}, "whatsappBotones")) {
    causas.push(...causasDeBotonesWhatsApp(landing, observacion?.whatsappBotones ?? []));
  }

  const posts = postsDeAlta(observacion?.peticiones);
  if (posts.length !== pasos.length) {
    causas.push(`se esperaban ${pasos.length} POST a /api/lead y hubo ${posts.length}`);
  }
  for (const post of posts) {
    if (Number(post.status) !== 200) {
      causas.push(describirAlta(post) || `POST /api/lead respondió ${post.status || "(sin respuesta)"}`);
    }
  }
  // Identidad del alta. La mayoría de flujos NO devuelve `lead_id` en el
  // cuerpo (`handleLeadRequest` cierra con `{ ok, redirect }`): el alta se
  // identifica entonces por la fila de la hoja, que es la misma prueba de
  // persistencia. Sin id y sin fila no hay manera de saber que el lead existe.
  const traeId = posts.some((post) => typeof post.cuerpo?.lead_id === "string" && post.cuerpo.lead_id.length > 0);
  if (!traeId && hoja?.estado === "encontrada") {
    notas.push(`alta identificada por la fila ${hoja.fila} de la hoja «${landing.hoja.tab}» (la respuesta no trae lead_id)`);
  } else if (!traeId && hoja?.estado === "no-verificable") {
    // Decisión del dueño (Q2B): si esta corrida no puede leer la hoja, la fila
    // se marca no verificable y no se rompe el veredicto.
    notas.push(`lead_id y fila no verificables: esta corrida no puede leer la hoja (${hoja.motivo ?? "sin credenciales"})`);
  } else if (!traeId && local && !hoja) {
    // Sin credenciales en desarrollo no se puede exigir prueba de persistencia:
    // el servidor de desarrollo resuelve el alta en memoria.
    notas.push("lead_id y fila no verificables: corrida local sin credenciales de hoja");
  } else if (!traeId) {
    causas.push("ninguna respuesta de /api/lead trajo lead_id");
  }

  const envio = observacion?.envio;
  if (envio) {
    if (envio.boton?.deshabilitado !== true) {
      causas.push("el botón de envío no se deshabilita mientras envía");
    }
    if (landing.envio?.ariaBusy && envio.boton?.ariaBusy !== "true") {
      causas.push("el botón no marca aria-busy mientras envía");
    }
    if (landing.envio?.etiqueta && envio.boton?.etiqueta !== landing.envio.etiqueta) {
      causas.push(
        `el botón no muestra «${landing.envio.etiqueta}» mientras envía (mostró «${envio.boton?.etiqueta ?? ""}»)`,
      );
    }
    if (typeof envio.altasDespues === "number" && envio.altasDespues !== envio.altasAntes) {
      causas.push(`el segundo clic abrió otra alta a /api/lead (${envio.altasDespues} altas)`);
    }
  }

  // Píxel de Meta: la marca que `PixelManager` deja en la página. Se exige en
  // las dos direcciones —que el evento esperado esté y que el prohibido no—
  // porque el fallo real no fue «no dispara»: fue disparar donde no tocaba
  // (una landing metiendo la cuota y el píxel de otra clínica).
  const pixel = landing.pixel;
  if (pixel) {
    const eventos = (observacion?.pixelEventos ?? []).map((evento) =>
      typeof evento === "string" ? evento : evento?.nombre,
    );
    const seDisparo = (nombre) => eventos.includes(nombre);
    for (const nombre of pixel.espera ?? []) {
      if (!seDisparo(nombre)) {
        const vistos = eventos.length > 0 ? `disparó: ${eventos.join(", ")}` : "no disparó ningún evento";
        causas.push(`no se disparó el evento «${nombre}» del píxel (${vistos})`);
      }
    }
    for (const nombre of pixel.prohibe ?? []) {
      if (seDisparo(nombre)) {
        causas.push(`se disparó el evento «${nombre}» del píxel y no debía`);
      }
    }
    if (causas.length === 0) {
      notas.push(`píxel: ${(pixel.espera ?? []).join(", ") || "sin eventos exigidos"} ✓`);
    }
  }

  // Clic de WhatsApp: la respuesta del endpoint y, con `recorded:true`, la fila
  // de `WHATSAPP` con su SLUG, BOTON y SECCION. Una landing sin botón declara
  // `whatsapp: null` con su razón y no entra aquí (no hay clic que medir). Sólo
  // se juzga cuando el recorrido intentó medirlo (`observacion.whatsapp` existe):
  // una observación sintética sin ese campo no es un clic fallido.
  if (landing.whatsapp && Object.prototype.hasOwnProperty.call(observacion ?? {}, "whatsapp")) {
    const deWhatsApp = evaluarClicWhatsApp({
      clic: observacion?.whatsapp,
      fila: whatsapp,
      enviado: observacion?.whatsapp?.enviado,
    });
    causas.push(...deWhatsApp.causas);
    notas.push(...deWhatsApp.notas);
  }

  if (hoja?.estado === "ausente") {
    causas.push(`la fila no aparece en la hoja «${landing.hoja.tab}»${hoja.motivo ? `: ${hoja.motivo}` : ""}`);
  } else if (hoja?.estado === "corrida") {
    // La fila existe pero el ID no está en SU columna: es el rojo que costó
    // días en Lahera, y no puede colarse como verde por no ser «ausente».
    causas.push(
      `la fila ${hoja.fila} de la hoja «${landing.hoja.tab}» está corrida${hoja.motivo ? `: ${hoja.motivo}` : ""}`,
    );
  } else if (hoja?.estado === "no-verificable") {
    notas.push(`fila no verificable en la hoja «${landing.hoja.tab}»: ${hoja.motivo ?? "sin credenciales"}`);
  } else if (hoja?.estado === "encontrada") {
    notas.push(`fila ${hoja.fila} en la hoja «${landing.hoja.tab}»`);
    causas.push(...causasDeOcultado(hoja, notas));
    // La fila existe, pero ¿está cada campo en su columna? Una fila corrida
    // también existe: así pasó desapercibido el alta de Lahera.
    causas.push(...causasDeColumnas(landing, undefined, hoja, telefono));
  }

  return {
    estado: causas.length > 0 ? "rojo" : "verde",
    causas,
    notas,
    opcional: esOpcional(landing),
  };
}

/**
 * Veredicto de una VARIANTE.
 *
 * La variante declara su propio resultado esperado y aquí se comprueba ESE, no
 * el del camino feliz: destino (`espera`, o `null` para no exigir ninguno), si
 * debe escribir fila (`hoja`), los eventos de píxel (`pixel`) y, cuando el
 * producto debe rechazar el envío, el mensaje visible (`rechazo`). Una variante
 * cuyo resultado no coincide es roja y su causa nombra la variante.
 */
export function evaluarVariante(landing, variante, observacion, { hoja, local = false, telefono } = {}) {
  const causas = [];
  const notas = [];
  const nombre = variante?.nombre ?? "(sin nombre)";
  const prefijo = `variante «${nombre}»`;
  const opcional = esOpcional(landing);

  if (observacion?.fallo) {
    notasDeLaFilaTrasElFallo(landing, hoja, notas);
    return { estado: "rojo", causas: [`${prefijo}: ${String(observacion.fallo)}`], notas, opcional };
  }

  const status = Number(observacion?.status ?? 0);
  if (status !== 200) {
    causas.push(`${prefijo}: ${status > 0 ? `HTTP ${status} en ${landing.ruta}` : `sin código HTTP en ${landing.ruta}`}`);
  }

  for (const mensaje of observacion?.errores ?? []) causas.push(`${prefijo}: error de consola: ${mensaje}`);
  for (const mensaje of observacion?.excepciones ?? []) causas.push(`${prefijo}: excepción en la página: ${mensaje}`);

  const posts = postsDeAlta(observacion?.peticiones);
  const pasos = pasosDeVariante(landing, variante);
  // Sólo cuentan las altas: un recorrido multipaso tiene pasos que navegan sin
  // enviar nada (marcar una respuesta y pasar al siguiente).
  const altasEsperadas = variante?.rechazo ? 1 : pasos.filter((paso) => paso.enviar === true).length;
  if (posts.length !== altasEsperadas) {
    causas.push(`${prefijo}: se esperaban ${altasEsperadas} POST a /api/lead y hubo ${posts.length}`);
  }

  if (variante?.rechazo) {
    const selector = variante.rechazo.selector ?? "(sin selector)";
    const texto = String(observacion?.error?.texto ?? "").trim();
    const esperado = String(variante.rechazo.texto ?? "").trim();
    if (!texto) {
      causas.push(`${prefijo}: no se mostró el mensaje de rechazo (${selector})`);
    } else if (esperado && !texto.toLowerCase().includes(esperado.toLowerCase())) {
      causas.push(`${prefijo}: el mensaje de rechazo «${texto}» no menciona «${esperado}»`);
    } else {
      notas.push(`rechazo a la vista: «${texto}»`);
    }
    for (const post of posts) {
      if (Number(post.status) !== 400) {
        const motivo = String(post.fallo ?? "").trim();
        const cuerpo = cuerpoEnUnaLinea(post.cuerpo);
        const cola = motivo ? `: ${motivo}` : cuerpo ? ` (${cuerpo})` : "";
        causas.push(
          `${prefijo}: el envío inválido respondió ${post.status || "(sin respuesta)"}${cola} en vez de rechazarse con 400`,
        );
      }
    }
    if (!coincideEspera(observacion?.urlFinal, landing.ruta)) {
      causas.push(`${prefijo}: tras el rechazo la página se fue a ${observacion?.urlFinal ?? "(sin URL)"}, no se quedó en la landing`);
    }
  } else {
    for (const post of posts) {
      if (Number(post.status) !== 200) {
        causas.push(`${prefijo}: ${describirAlta(post) || `POST /api/lead respondió ${post.status || "(sin respuesta)"}`}`);
      }
    }
    if (variante?.espera === null || variante?.espera === undefined) {
      notas.push("la variante no exige destino");
    } else if (!coincideEspera(observacion?.urlFinal, variante.espera)) {
      causas.push(
        `${prefijo}: el flujo declara ${variante.espera} y la landing llevó a ${observacion?.urlFinal ?? "(sin URL)"}; no es la esperada por la variante`,
      );
    }
  }

  const pixel = variante?.pixel ?? landing.pixel;
  if (pixel) {
    const eventos = (observacion?.pixelEventos ?? []).map((evento) =>
      typeof evento === "string" ? evento : evento?.nombre,
    );
    for (const evento of pixel.espera ?? []) {
      if (!eventos.includes(evento)) {
        const vistos = eventos.length > 0 ? `disparó: ${eventos.join(", ")}` : "no disparó ningún evento";
        causas.push(`${prefijo}: no se disparó el evento «${evento}» del píxel (${vistos})`);
      }
    }
    for (const evento of pixel.prohibe ?? []) {
      if (eventos.includes(evento)) {
        causas.push(`${prefijo}: se disparó el evento «${evento}» del píxel y no debía`);
      }
    }
  }

  const debiaEscribir = String(variante?.hoja ?? "si") === "si";
  if (hoja?.estado === "encontrada") {
    if (debiaEscribir) notas.push(`fila ${hoja.fila} en la hoja «${landing.hoja.tab}» ✓`);
    if (debiaEscribir) causas.push(...causasDeOcultado(hoja, notas));
    if (debiaEscribir) causas.push(...causasDeColumnas(landing, variante, hoja, telefono));
    else causas.push(`${prefijo}: escribió la fila ${hoja.fila} en la hoja «${landing.hoja.tab}» y no debía`);
  } else if (hoja?.estado === "corrida") {
    if (debiaEscribir) causas.push(`${prefijo}: la fila ${hoja.fila} está corrida: ${hoja.motivo}`);
  } else if (hoja?.estado === "ausente") {
    if (debiaEscribir) {
      causas.push(`${prefijo}: la fila no aparece en la hoja «${landing.hoja.tab}»${hoja.motivo ? `: ${hoja.motivo}` : ""}`);
    } else {
      notas.push(`no escribió fila en la hoja «${landing.hoja.tab}» ✓`);
    }
  } else {
    notas.push(
      `fila no verificable en la hoja «${landing.hoja.tab}»: ${hoja?.motivo ?? (local ? "corrida local" : "sin credenciales")}`,
    );
  }

  return { estado: causas.length > 0 ? "rojo" : "verde", causas, notas, opcional };
}

/** Líneas del resumen final, una o dos por landing (o por variante). */
export function resumir(resultados) {
  const lineas = [];
  for (const { landing, variante, evaluacion, leadId, telefono } of resultados) {
    const etiqueta = evaluacion.opcional ? `${evaluacion.estado} (opcional)` : evaluacion.estado;
    if (variante) {
      lineas.push(`${landing.clave} · variante «${variante.nombre}» · ${etiqueta}`);
    } else {
      lineas.push(`${landing.clave} · ${landing.clinica} ${landing.ruta} · ${etiqueta}`);
    }
    for (const nota of evaluacion.notas ?? []) lineas.push(`  · ${nota}`);
    for (const causa of evaluacion.causas ?? []) lineas.push(`  · ${causa}`);
    // La limpieza manual sólo tiene sentido si el alta llegó a una hoja real.
    const enLaHoja = (evaluacion.notas ?? []).some((nota) => /^fila \d+ en la hoja/.test(nota));
    if (enLaHoja) {
      lineas.push(
        `  · fila de prueba: lead_id ${leadId ?? "(sin id)"} · teléfono ${telefono ?? "(sin teléfono)"} — bórrala con: npm run smoke:limpiar -- --telefono=${telefono ?? ""}`,
      );
    } else if (leadId) {
      lineas.push(`  · alta de prueba: lead_id ${leadId} · teléfono ${telefono ?? "(sin teléfono)"} — no llegó a la hoja (local o mock)`);
    }
  }
  return lineas;
}

/** Exit code: 1 si alguna landing OBLIGATORIA está roja. */
export function codigoSalida(resultados) {
  return resultados.some(({ evaluacion }) => evaluacion.estado === "rojo" && !evaluacion.opcional) ? 1 : 0;
}
