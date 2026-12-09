/**
 * Lógica determinista de `npm run smoke:limpiar`, sin red y sin Google.
 *
 * Vive aparte para poder probarla con vitest: la cabecera se localiza por
 * NOMBRE, no por posición fija, y sólo se borra una fila cuando se cumplen las
 * DOS condiciones (el nombre empieza por SMOKE **y** el teléfono es el pedido).
 * Todo lo que no cumple las dos se informa y se deja intacto.
 *
 * Aquí también vive el ORDEN de los pasos de `smoke:build` y de `desplegar`:
 * los dos ejecutan `limpiar` el primero, y ese orden se prueba con vitest.
 * Este módulo no toca el disco, ni la red, ni las credenciales: por eso se
 * puede cargar en una prueba.
 */

/** Prefijo que marca una fila como alta de prueba del smoke. */
export const PREFIJO_PRUEBA = "SMOKE";

/**
 * Ritmo por defecto entre peticiones a Sheets.
 *
 * Google impone 60 lecturas por minuto y usuario. La limpieza corre JUSTO
 * después del smoke completo (que ya se ha comido buena parte de la cuota), así
 * que su propia ráfaga era la que cruzaba el límite y dejaba el run en rojo por
 * infraestructura. ~50 por minuto deja aire sin volver eterno el paso.
 */
export const RITMO_MS = 1200;
/** Tope de una espera suelta: más allá, insistir no arregla la cuota. */
export const ESPERA_MAXIMA_MS = 30_000;

/**
 * «Se acabó la cuota» (HTTP 429): infraestructura, no un fallo del despliegue.
 *
 * La limpieza no puede decir que todo está limpio cuando no lo está, pero
 * tampoco puede tumbar un despliegue correcto porque Google no diera turno. La
 * distinción viaja en el TIPO del error para que nadie tenga que mirar el texto.
 */
export class CuotaAgotadaError extends Error {
  constructor(mensaje) {
    super(mensaje);
    this.name = "CuotaAgotadaError";
    this.cuota = true;
  }
}

/** ¿Este error es «se acabó la cuota» y no un fallo de verdad? */
export function esCuotaAgotada(error) {
  return error instanceof CuotaAgotadaError || error?.cuota === true;
}

function dormirDeVerdad(ms) {
  return new Promise((resolver) => setTimeout(resolver, ms));
}

/** El ritmo configurado en el entorno del proceso, o el de por defecto. */
function ritmoDelEntorno() {
  const crudo = process.env.SMOKE_LIMPIAR_RITMO_MS;
  if (crudo === undefined || String(crudo).trim() === "") return RITMO_MS;
  const ms = Number(crudo);
  return Number.isFinite(ms) && ms >= 0 ? ms : RITMO_MS;
}

/**
 * Ritmo entre peticiones a Sheets, con backoff exponencial acotado.
 *
 * Es ritmo, no reintento: la espera va ANTES de cada petición, así que las
 * lecturas y los borrados nunca salen en ráfaga contra el límite por minuto.
 * Cuando Sheets contesta 429 (`castigar`) el intervalo se dobla hasta un techo;
 * cuando la petición sale bien (`aliviar`) vuelve poco a poco al mínimo. Nada de
 * esperas fijas grandes: el que espera es el que se topó con el límite.
 *
 * `ahora` y `dormir` se inyectan para poder probarlo sin reloj ni pausas.
 */
export function crearRitmo({
  intervaloMs = ritmoDelEntorno(),
  maxMs = 15_000,
  ahora = () => Date.now(),
  dormir = dormirDeVerdad,
} = {}) {
  const minimo = Math.max(0, intervaloMs);
  const techo = Math.max(minimo, maxMs);
  let intervalo = minimo;
  let ultima = null;
  let bloqueos = 0;
  return {
    intervalo: () => intervalo,
    bloqueos: () => bloqueos,
    async antesDePedir() {
      if (ultima !== null && intervalo > 0) {
        const falta = intervalo - (ahora() - ultima);
        if (falta > 0) await dormir(falta);
      }
      ultima = ahora();
    },
    castigar() {
      bloqueos += 1;
      intervalo = Math.min(Math.max(intervalo, 1) * 2, techo);
    },
    aliviar() {
      intervalo = Math.max(minimo, Math.floor(intervalo * 0.8));
    },
  };
}

/**
 * Petición a Sheets con reintento para lo que NO es un fallo: Google limita la
 * frecuencia (429) y a veces devuelve un 5xx pasajero. Una corrida hace cientos
 * de peticiones, y el borrado va una por fila: sin reintento, un 429 en la
 * relectura deja el despliegue en ROJO con la hoja ya limpia (pasó el 2026-12-06
 * con la fila 89 de Trinidad). Solo se reintenta lo reintentable: un 403 o un
 * 404 se devuelven tal cual para que el error se vea.
 *
 * La espera entre intentos CRECE y está ACOTADA (`esperaMaxMs`): un 429 no se
 * agota en dos segundos, y una cuota caída no deja el paso esperando media hora.
 * Con `ritmo`, además, cada intento respeta el turno y un 429 lo espacia más.
 */
export async function pedirConEspera(
  url,
  init,
  {
    fetchFn = fetch,
    intentos = 6,
    esperaMs = 2000,
    esperaMaxMs = ESPERA_MAXIMA_MS,
    ritmo,
    dormir = dormirDeVerdad,
  } = {},
) {
  let respuesta;
  let ultimoError;
  for (let intento = 1; intento <= intentos; intento += 1) {
    if (ritmo) await ritmo.antesDePedir();
    try {
      respuesta = await fetchFn(url, init);
      const reintentable = respuesta.status === 429 || respuesta.status >= 500;
      if (!reintentable) {
        ritmo?.aliviar();
        return respuesta;
      }
      if (respuesta.status === 429) ritmo?.castigar();
      if (intento === intentos) return respuesta;
    } catch (error) {
      // `fetch failed`: la red se cayó a mitad de la corrida. Es justo lo que
      // pasó el 2026-12-06 y dejó dos hojas «con error» sin que nada estuviera
      // mal en ellas. Se reintenta igual que un 429; si se agota, se propaga.
      ultimoError = error;
      if (intento === intentos) throw error;
    }
    const espera = Math.min(esperaMs * 2 ** (intento - 1), esperaMaxMs);
    if (espera > 0) await dormir(espera);
  }
  if (ultimoError) throw ultimoError;
  return respuesta;
}

/** Mayúsculas y sin tildes: una cabecera «Teléfono» y «TELEFONO» son la misma. */
export function normalizar(valor) {
  return String(valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toUpperCase();
}

/** Sólo dígitos de un teléfono (para comparar 600 11 12 22 con 600111222). */
export function soloDigitos(valor) {
  return String(valor ?? "").replace(/\D/g, "");
}

/**
 * Columnas de la cabecera VIVA de la hoja, por nombre.
 *
 * Devuelve los índices 0-based y la lista de las que faltan: nunca una posición
 * fija, porque una columna nueva en medio movería todo.
 */
export function columnasDeCabecera(cabecera) {
  const celdas = (cabecera ?? []).map(normalizar);
  const buscar = (...nombres) => {
    for (const nombre of nombres) {
      const indice = celdas.indexOf(nombre);
      if (indice !== -1) return indice;
    }
    return -1;
  };
  const columnas = {
    nombre: buscar("NOMBRE"),
    // Las pestañas de KP llaman «MOVIL» a la columna del teléfono: se aceptan las
    // dos cabeceras reales, nunca una posición fija.
    telefono: buscar("TELEFONO", "MOVIL", "TELEFONO DE CONTACTO", "MOVIL DE CONTACTO"),
    fecha: buscar("FECHA", "FECHA ENTRADA", "FECHA DE ALTA", "FECHA ALTA"),
  };
  const faltan = [];
  if (columnas.nombre === -1) faltan.push("NOMBRE");
  if (columnas.telefono === -1) faltan.push("TELEFONO");
  return { columnas, faltan, celdas };
}

/** La celda `indice` de una fila, como texto recortado (o "" si no existe). */
function valorDeCelda(fila, indice) {
  return indice >= 0 ? String(fila?.[indice] ?? "").trim() : "";
}

/**
 * Las DOS condiciones de una fila de prueba: el nombre empieza por `SMOKE` y el
 * teléfono es el buscado.
 *
 * Lo usan el plan (`filasDePrueba`) y la comprobación justo antes de borrar
 * (`comprobarFilaSigueIgual`): una sola definición, para que el plan y la
 * verificación no puedan discrepar.
 *
 * `objetivo` son los últimos 9 dígitos del teléfono pedido. Sin objetivo (el
 * filtro de la línea de comandos está vacío) sirve cualquier teléfono con al
 * menos 6 dígitos **o ninguno**: una fila `SMOKE` sin teléfono es una huérfana
 * que dejó el paso 1 a medias (el alta exige teléfono, así que no puede ser de
 * un paciente real) y hay que poder borrarla.
 */
function cumpleCondiciones({ nombre, telefono }, { objetivo, exacto = false }) {
  const digitos = soloDigitos(telefono);
  const empiezaPorSmoke = normalizar(nombre).startsWith(PREFIJO_PRUEBA);
  let coincideTelefono;
  if (objetivo) {
    coincideTelefono = digitos.slice(-9) === objetivo;
  } else if (exacto) {
    // Verificación antes de borrar: la fila releída tiene que seguir con el
    // MISMO teléfono que se leyó, y una huérfana tiene que seguir sin ninguno
    // (si alguien se lo pone, deja de coincidir y no se borra).
    coincideTelefono = digitos.length === 0;
  } else {
    coincideTelefono = digitos.length === 0 || digitos.length >= 6;
  }
  return { empiezaPorSmoke, coincideTelefono };
}

/**
 * Firma de una fila CORRIDA una columna.
 *
 * Si la app escribió la fila desplazada, `NOMBRE` y `TELEFONO` no caen en su
 * columna: buscar solo ahí hace que esas filas de prueba queden invisibles para
 * la limpieza (así sobrevivieron 12 en `LEADS` de GOI). Se reconocen por el
 * marcador `SMOKE` en CUALQUIER celda de la fila —un paciente real nunca lo
 * lleva— más el teléfono buscado en otra celda. Sin el marcador no se toca nada.
 */
function firmaCorrida(fila, { objetivo }) {
  const celdas = (fila ?? []).map((celda) => String(celda ?? "").trim());
  // El correo de prueba (`smoke@example.com`) viaja en filas de pacientes
  // reales que se probaron a mano: no es marca de fila de prueba. El marcador
  // tiene que estar en una celda que no sea un correo.
  const marcador = celdas.find(
    (celda) => !celda.includes("@") && normalizar(celda).startsWith(PREFIJO_PRUEBA),
  );
  if (!marcador) return null;
  const telefono = celdas.find((celda) => {
    // Una fecha también son dígitos: `06/12/2026` no es un teléfono.
    if (/^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}/.test(celda)) return false;
    const digitos = soloDigitos(celda);
    return digitos.length >= 9 && (objetivo ? digitos.slice(-9) === objetivo : true);
  });
  if (!telefono) return null;
  const nombre = marcador;
  const fecha = celdas.find((celda) => /^\d{2}\/\d{2}\/\d{4}/.test(celda)) ?? "";
  return { nombre, telefono, fecha };
}

/**
 * ¿La fila que se va a borrar sigue siendo la de prueba que se leyó?
 *
 * Se llama JUSTO ANTES de cada `deleteDimension`, sobre una relectura de esa
 * fila por su número: entre la lectura del principio y el borrado la hoja pudo
 * cambiar (alguien borró una fila a mano, otra corrida escribió), y entonces el
 * número apunta a otra fila. Se exigen las dos condiciones de siempre —el
 * nombre sigue empezando por `SMOKE` y el teléfono sigue siendo el buscado— y,
 * si falla una, la fila no se toca.
 *
 * `telefonoEsperado` es el teléfono de la fila tal como se leyó: sin filtro en
 * la línea de comandos, el «buscado» es ese, no «cualquiera con 6 dígitos».
 * Cuando la fila es una huérfana sin teléfono, el «buscado» es vacío y la
 * segunda condición pasa a ser «sigue sin teléfono»: si entre la lectura y el
 * borrado alguien se lo pone, la fila ya no coincide y no se toca.
 */
export function comprobarFilaSigueIgual(celdas, { columnas, telefonoEsperado = "" } = {}) {
  const nombre = valorDeCelda(celdas, columnas?.nombre);
  const telefono = valorDeCelda(celdas, columnas?.telefono);
  const objetivo = soloDigitos(telefonoEsperado).slice(-9);
  const { empiezaPorSmoke, coincideTelefono } = cumpleCondiciones(
    { nombre, telefono },
    { objetivo, exacto: true },
  );
  if (!empiezaPorSmoke || !coincideTelefono) {
    // Una fila escrita desplazada una columna conserva la firma del smoke aunque
    // sus valores no estén bajo su nombre: se reconoce y se borra igual. Sólo se
    // busca la firma cuando el marcador NO está donde toca: si el nombre sí
    // empieza por SMOKE y lo que no cuadra es el teléfono, es otra fila, no una
    // fila corrida.
    const corrida = empiezaPorSmoke ? null : firmaCorrida(celdas, { objetivo });
    if (corrida) {
      return { coincide: true, motivo: "fila corrida una columna", ...corrida };
    }
  }
  if (!empiezaPorSmoke) {
    return {
      coincide: false,
      motivo: `el nombre ya no empieza por ${PREFIJO_PRUEBA} («${nombre || "(vacío)"}»)`,
      nombre,
      telefono,
    };
  }
  if (!coincideTelefono) {
    return {
      coincide: false,
      motivo: `el teléfono ya no es el buscado («${telefono || "(vacío)"}» en vez de «${telefonoEsperado || "(vacío)"}»)`,
      nombre,
      telefono,
    };
  }
  return { coincide: true, motivo: "", nombre, telefono };
}

/**
 * Separa las filas de prueba (se borran) de las que sólo se parecen (se
 * informan y no se tocan).
 *
 * `telefono` es el filtro pedido en la línea de comandos; vacío significa «el
 * de cualquier corrida del smoke», y entonces la condición del teléfono es que
 * exista uno con al menos 6 dígitos **o que la fila no tenga teléfono**: esas
 * huérfanas son de prueba (el nombre lo dice) y el alta exige teléfono, así
 * que borrarlas no puede llevarse por delante a ningún paciente. Con un
 * teléfono pedido, en cambio, sólo se borra esa fila: una huérfana se informa
 * y se deja.
 *
 * `filaInicial` es el número de hoja de `filas[0]`. Se lee la pestaña en una
 * VENTANA acotada (las últimas filas con contenido), así que la primera fila
 * leída rara vez es la 1: sin este desfase el plan borraría las filas
 * equivocadas. Por defecto 1, que es la pestaña leída entera desde arriba.
 */
export function filasDePrueba(filas, { columnas, telefono = "", filaInicial = 1 } = {}) {
  const filtro = soloDigitos(telefono);
  const objetivo = filtro ? filtro.slice(-9) : "";
  const borrar = [];
  const ignoradas = [];

  for (let indice = 1; indice < (filas?.length ?? 0); indice += 1) {
    const fila = filas[indice] ?? [];
    const numeroFila = filaInicial + indice;
    const nombre = valorDeCelda(fila, columnas.nombre);
    const telefonoFila = valorDeCelda(fila, columnas.telefono);
    const fecha = valorDeCelda(fila, columnas.fecha);
    const { empiezaPorSmoke, coincideTelefono } = cumpleCondiciones(
      { nombre, telefono: telefonoFila },
      { objetivo },
    );
    if (empiezaPorSmoke && coincideTelefono) {
      borrar.push({ numeroFila, nombre, telefono: telefonoFila, fecha });
      continue;
    }
    if (!empiezaPorSmoke || !coincideTelefono) {
      // La firma de fila corrida sólo vale cuando el marcador no está bajo
      // NOMBRE: si el nombre es de prueba y no cuadra el teléfono, es otra fila.
      const corrida = empiezaPorSmoke ? null : firmaCorrida(fila, { objetivo });
      if (corrida) {
        borrar.push({
          numeroFila,
          nombre: corrida.nombre,
          telefono: corrida.telefono,
          fecha: corrida.fecha,
          corrida: true,
        });
        continue;
      }
    }
    if (empiezaPorSmoke && objetivo) {
      ignoradas.push({
        numeroFila,
        nombre,
        telefono: telefonoFila,
        motivo: `el teléfono ${telefonoFila || "(vacío)"} no es el pedido (${telefono})`,
      });
    } else if (empiezaPorSmoke) {
      ignoradas.push({
        numeroFila,
        nombre,
        telefono: telefonoFila,
        motivo: "el teléfono de la fila no identifica un alta (menos de 6 dígitos)",
      });
    } else if (objetivo && coincideTelefono) {
      ignoradas.push({
        numeroFila,
        nombre: nombre || "(sin nombre)",
        telefono: telefonoFila,
        motivo: `el nombre no empieza por ${PREFIJO_PRUEBA}`,
      });
    }
  }
  return { borrar, ignoradas };
}

/**
 * Rangos `deleteDimension` de una vez, en orden descendente.
 *
 * Se borra de abajo arriba para que los índices de las filas anteriores sigan
 * siendo válidos, y las filas contiguas se agrupan en un solo rango. `startIndex`
 * es 0-based y sin contar la cabecera: la fila N de la hoja empieza en N-1.
 */
export function rangosDescendentes(filas) {
  const ordenadas = [...(filas ?? [])].sort((a, b) => b.numeroFila - a.numeroFila);
  const rangos = [];
  for (const { numeroFila } of ordenadas) {
    const inicio = numeroFila - 1;
    const ultimo = rangos[rangos.length - 1];
    if (ultimo && ultimo.startIndex === inicio + 1) {
      ultimo.startIndex = inicio;
      continue;
    }
    rangos.push({ startIndex: inicio, endIndex: inicio + 1 });
  }
  return rangos;
}

/**
 * Borra las filas planeadas, verificando cada una justo antes de tocarla.
 *
 * Recorre las filas de ABAJO ARRIBA y borra de una en una: así un borrado no
 * invalida los números de las que faltan y nunca se reutiliza un índice
 * calculado antes. Antes de cada borrado se relee esa fila y se exigen las dos
 * condiciones; si no se cumplen, la fila no se toca y se sigue con la
 * siguiente. Una fila que ya no existe (la borró alguien a mano) tampoco es un
 * error: se informa y se sigue.
 *
 * `comprobar(celdas, { columnas, telefonoEsperado })` decide si la fila releída
 * sigue siendo la planeada. Por defecto es la comprobación de las altas de
 * `LEADS`; la limpieza de `WHATSAPP` pasa la suya (LANDING con `test=1`).
 *
 * `leerFila(numeroFila)` devuelve las celdas releídas o `null` si la fila ya no
 * está; `borrarRango(numeroFila)` borra esa fila. Se inyectan para poder probar
 * el orden y las comprobaciones sin red ni Google.
 *
 * Si aparece un 429 (`esCuotaAgotada`), NO es un fallo de la fila ni del
 * producto: se para el recorrido y se devuelve `{ cuota: true, pendientes }`
 * con las filas que quedaron sin borrar, para que quien llama lo diga con esas
 * palabras. Cualquier otro error sigue contando como fallo.
 */
export async function borrarFilasVerificadas({
  filas,
  columnas,
  leerFila,
  borrarRango,
  comprobar = comprobarFilaSigueIgual,
  log = () => {},
}) {
  const ordenadas = [...(filas ?? [])].sort((a, b) => b.numeroFila - a.numeroFila);
  let borradas = 0;
  let saltadas = 0;
  let fallos = 0;

  for (let posicion = 0; posicion < ordenadas.length; posicion += 1) {
    const fila = ordenadas[posicion];
    let celdas;
    try {
      celdas = await leerFila(fila.numeroFila);
    } catch (error) {
      // Un 429 no es un fallo de la fila: es que Google no da turno. Se para
      // aquí y se devuelven las que quedaron sin borrar, para informarlo.
      if (esCuotaAgotada(error)) {
        return { borradas, saltadas, fallos, cuota: true, pendientes: ordenadas.length - posicion };
      }
      fallos += 1;
      log(`fila ${fila.numeroFila}: no se pudo comprobar (${error?.message ?? error}), no se borra`);
      continue;
    }
    if (!celdas) {
      saltadas += 1;
      log(`fila ${fila.numeroFila}: ya no existe (la borró alguien a mano), no se borra`);
      continue;
    }
    const comprobacion = comprobar(celdas, { columnas, telefonoEsperado: fila.telefono });
    if (!comprobacion.coincide) {
      saltadas += 1;
      log(`fila ${fila.numeroFila}: ya no coincide, no se borra — ${comprobacion.motivo}`);
      continue;
    }
    try {
      await borrarRango(fila.numeroFila);
      borradas += 1;
      const detalle = comprobacion.descripcion ?? [comprobacion.nombre, comprobacion.telefono].filter(Boolean).join(" · ");
      log(`fila ${fila.numeroFila}: verificada y borrada${detalle ? ` · ${detalle}` : ""}`);
    } catch (error) {
      if (esCuotaAgotada(error)) {
        return { borradas, saltadas, fallos, cuota: true, pendientes: ordenadas.length - posicion };
      }
      fallos += 1;
      log(`fila ${fila.numeroFila}: error al borrar (${error?.message ?? error})`);
    }
  }

  return { borradas, saltadas, fallos };
}

/**
 * Columnas de la pestaña `WHATSAPP`, por NOMBRE de cabecera. No se exigen
 * FECHA ni TEXTO: para borrar una fila de prueba basta con identificarla por
 * `LANDING` y, si están, comprobar el resto.
 *
 * Devuelve los índices 0-based y las que faltan: nunca una posición fija.
 */
export function columnasDeCabeceraWhatsApp(cabecera) {
  const celdas = (cabecera ?? []).map(normalizar);
  const buscar = (...nombres) => {
    for (const nombre of nombres) {
      const indice = celdas.indexOf(nombre);
      if (indice !== -1) return indice;
    }
    return -1;
  };
  const columnas = {
    fecha: buscar("FECHA"),
    landing: buscar("LANDING"),
    slug: buscar("SLUG"),
    boton: buscar("BOTON"),
    seccion: buscar("SECCION"),
  };
  const faltan = [];
  if (columnas.landing === -1) faltan.push("LANDING");
  return { columnas, faltan, celdas };
}

/** ¿El `LANDING` de esta fila trae `test=1`? (la marca del smoke, no `test=10`) */
export function esLandingDePruebaWhatsApp(valor) {
  try {
    const url = new URL(String(valor ?? ""), "http://smoke.invalid");
    return url.searchParams.get("test") === "1";
  } catch {
    return false;
  }
}

/**
 * Filas de `WHATSAPP` que dejó una corrida del smoke: `LANDING` contiene
 * `test=1`. Una fila de un clic real nunca lo lleva (el usuario no visita la
 * landing con la query del smoke), así que no se toca.
 *
 * Devuelve `{ borrar }`, con la fila y sus valores para poder verificar antes
 * de cada `deleteDimension`. `fecha` es informativa; no decide nada.
 */
export function filasDePruebaWhatsApp(filas, { columnas, filaInicial = 1 } = {}) {
  const borrar = [];
  if (!columnas) return { borrar };
  for (let indice = 1; indice < (filas?.length ?? 0); indice += 1) {
    const fila = filas[indice] ?? [];
    const landing = valorDeCelda(fila, columnas.landing);
    if (!esLandingDePruebaWhatsApp(landing)) continue;
    borrar.push({
      numeroFila: filaInicial + indice,
      landing,
      slug: valorDeCelda(fila, columnas.slug),
      boton: valorDeCelda(fila, columnas.boton),
      seccion: valorDeCelda(fila, columnas.seccion),
      fecha: valorDeCelda(fila, columnas.fecha),
      telefono: "",
    });
  }
  return { borrar };
}

/**
 * Justo antes de borrar una fila de `WHATSAPP`, la relectura tiene que seguir
 * trayendo `test=1` en `LANDING`: entre el plan y el borrado la hoja pudo
 * cambiar y el número apuntar a una fila de un clic real.
 */
export function comprobarFilaWhatsAppSigueIgual(celdas, { columnas } = {}) {
  const landing = valorDeCelda(celdas, columnas?.landing);
  if (!esLandingDePruebaWhatsApp(landing)) {
    return {
      coincide: false,
      motivo: `su LANDING ya no trae test=1 («${landing || "(vacío)"}»)`,
      landing,
    };
  }
  const detalle = [valorDeCelda(celdas, columnas?.slug), valorDeCelda(celdas, columnas?.boton), valorDeCelda(celdas, columnas?.seccion)]
    .filter(Boolean)
    .join(" · ");
  return { coincide: true, motivo: "", landing, descripcion: detalle };
}

/**
 * Pasos de `npm run smoke:build`, en orden. `limpiar` va el PRIMERO: las
 * sobras que dejó una corrida que se cortó ayer las limpia la de hoy, sin
 * depender de que ninguna termine bien. `build.mjs` ejecuta esta lista tal cual.
 */
export const PASOS_BUILD = ["limpiar", "alcance", "compilar", "probar"];

/**
 * Pasos de `npm run desplegar`, en orden. Igual que en `smoke:build`, `limpiar`
 * va el primero; `desplegar.mjs` ejecuta esta lista tal cual.
 */
export const PASOS_DESPLEGAR = [
  "limpiar",
  "comprobar-rama",
  "smoke-build",
  "marcar",
  "push",
  "esperar-despliegue",
  "smoke-produccion",
  "limpiar-final",
  "resumen",
];

/**
 * Hojas que se limpian y filtro de teléfono, a partir de los argumentos.
 *
 *   npm run smoke:limpiar                      todas las hojas declaradas
 *   npm run smoke:limpiar -- kp-dental         una clínica
 *   npm run smoke:limpiar -- --telefono=600111222
 */
export function seleccionarHojas(landings, argv = []) {
  const errores = [];
  const filtros = [];
  let telefono = "";

  for (const token of argv) {
    if (token.startsWith("--telefono=")) {
      const crudo = token.slice("--telefono=".length).trim();
      const digitos = soloDigitos(crudo);
      if (digitos.length < 6 || digitos.length > 15) {
        errores.push(`--telefono inválido: ${crudo || "(vacío)"} (se esperan entre 6 y 15 dígitos)`);
        continue;
      }
      telefono = crudo;
      continue;
    }
    if (token.startsWith("-")) {
      errores.push(`argumento desconocido: ${token} (formas: --telefono=…, <clave o clínica>)`);
      continue;
    }
    filtros.push(token);
  }

  const claves = landings.map((landing) => landing.clave).join(", ");
  for (const filtro of filtros) {
    if (!landings.some((landing) => landing.clave === filtro || landing.clinica === filtro)) {
      errores.push(`landing desconocida: ${filtro} (claves: ${claves})`);
    }
  }

  const hojas = [];
  const vistas = new Set();
  for (const landing of landings) {
    const nombrada = filtros.includes(landing.clave) || filtros.includes(landing.clinica);
    if (filtros.length > 0 && !nombrada) continue;
    const llave = `${landing.hoja.id}::${landing.hoja.tab}`;
    if (vistas.has(llave)) continue;
    vistas.add(llave);
    hojas.push({ ...landing.hoja, clave: landing.clave });
  }

  return { hojas, telefono, errores };
}
