/**
 * Validador del plan de campaña (T2).
 *
 * Puro: plan + estándar + contrato -> lista de errores. Sin red, sin env y sin
 * fs (los tres documentos los carga quien llama), para que sea determinista y
 * testeable sin tocar la API de Meta.
 *
 * Regla madre (S14): el estándar es la fuente de verdad y el ejecutor no lo
 * reinterpreta. Por eso el plan no puede declarar nada que viva en el estándar
 * —ubicaciones (S3/S4), edad y género (S9), destino, CTA, url_tags, píxel,
 * estado inicial (S2/S5/S11)—: cualquier intento se rechaza acá.
 */

import { esObjeto, noVacio } from "./util.mjs";
import { landingDePlan, motivoDeLanding } from "./nombre.mjs";

/** Claves que el plan sí puede declarar (todo lo demás es un error). */
const CLAVES_PLAN = [
  "version",
  "clinica",
  "sede",
  "landing",
  "canal",
  "estructura",
  "presupuesto_campana",
  "presupuesto_conjunto",
  "conjuntos",
];
const CLAVES_PRESUPUESTO = ["tipo", "importe", "moneda"];
const CLAVES_CONJUNTO = ["geolocalizacion", "anuncios"];
const CLAVES_GEO = [
  "tipo",
  "radio_km",
  "clave",
  "nombre",
  "pais",
  "radio_millas",
  "ciudades",
  "excluir",
  "excluir_regiones",
  "excluir_puntos",
  "puntos",
  "tipos_ubicacion",
];
/** Una entrada de `ciudades`: la misma forma que una ciudad suelta. */
const CLAVES_CIUDAD = ["clave", "nombre", "pais", "radio_millas"];
/**
 * Un pin: coordenadas y radio, en UNA unidad (S10). El plan declara la unidad
 * porque Meta distingue `distance_unit` y la campaña viva mezcla millas (radio
 * de ciudad y pines de exclusión) con kilómetros (radios de KP o Lahera).
 */
const CLAVES_PUNTO = ["lat", "lon", "radio_km", "radio_millas"];
/** Tipos de ubicación que devuelve la API; la campaña de Navidad usa los tres. */
const TIPOS_UBICACION = ["frequently_in", "home", "recent"];
const CLAVES_ANUNCIO = [
  "video",
  "video_id",
  "video_archivo",
  "imagen_archivo",
  "imagen_hash",
  "angulo",
  "titulo",
  "texto_principal",
];

/**
 * Claves que sólo existen en un pedido de preparación (`--preparar`, S19): el
 * enlace del vídeo todavía no descargado. En un plan normal se rechaza.
 */
const CLAVES_ANUNCIO_PREPARAR = ["video_url"];

/**
 * S16 · promesas que la landing no sostiene y que el validador no puede
 * comprobar (no la lee): se rechazan siempre y el dueño decide si las habilita.
 */
const PROMESAS_PROHIBIDAS = ["radiografía", "presupuesto por escrito", "valoración gratuita"];

/** Ubicaciones: se deciden en el estándar (S3/S4), nunca en el plan. */
const CLAVES_UBICACION = [
  "plataformas",
  "publisher_platforms",
  "posiciones",
  "facebook_positions",
  "instagram_positions",
  "audience_network_positions",
  "excluidas",
  "placements",
  "ubicaciones",
  "targeting",
];

/** Otros valores del estándar que el plan no redefine (S2, S5, S6, S9, S11, S12). */
const CLAVES_ESTANDAR = [
  "pixel",
  "evento",
  "promoted_object",
  "destination_type",
  "optimization_goal",
  "billing_event",
  "ubicacion_conversion", // legacy: se renombró a destination_type; sigue prohibido en el plan
  "anuncios_multianunciante",
  "edad_minima",
  "edad_maxima",
  "age_min",
  "age_max",
  "genero",
  "genders",
  "cta",
  "destino",
  "url_tags",
  "formulario_instantaneo",
  "complementos_navegador",
  "estado_inicial",
  "pujas",
  "compra",
  "categorias_especiales",
];

const ESTRUCTURAS = ["CBO", "ABO"];

/** S17 · el nombre de campaña y de conjunto se deriva: no se escribe en el plan. */
const NOMBRE_EN_PLAN =
  "el nombre de la campaña se deriva (S17): sacá \"nombre\" del plan, se compone con la clínica, la sede, el motivo, el presupuesto, el canal y el periodo";
const NOMBRE_EN_CONJUNTO =
  "el nombre del conjunto se deriva (S17): sacá \"nombre\" del conjunto, se compone con la clínica, la sede, el motivo y el número del conjunto";

/** Tipos de geolocalización con traducción definida a la API. */
const TIPOS_GEO = ["radio", "ciudad", "ciudades", "radios", "mixta"];

/**
 * Campos propios de cada tipo de geografía: los de un tipo no aplican al otro
 * (S14: no se ignoran en silencio, se rechazan).
 */
const CAMPOS_GEO = {
  radio: ["radio_km", "excluir", "excluir_regiones"],
  ciudad: ["clave", "nombre", "pais", "radio_millas"],
  // Varios municipios en un mismo conjunto: cada entrada se traduce a una
  // ciudad de Meta. Sin radio, Meta usa el término municipal, que es lo que
  // dibuja un área de pueblos y no un círculo.
  ciudades: ["ciudades"],
  // Varios pines con su radio: es cómo se dibuja un área con la interfaz.
  radios: ["puntos", "excluir", "excluir_regiones"],
  // Ciudad y pines en el mismo conjunto: así dibuja la campaña de Navidad de GOI
  // su área (Ciudad Real con 19 millas más dos pines de 10).
  mixta: ["ciudades", "puntos", "tipos_ubicacion"],
};

function revisarClaves(objeto, ruta, permitidas, error, mensajeDeNombre) {
  for (const clave of Object.keys(objeto)) {
    if (permitidas.includes(clave)) continue;
    const destino = ruta ? `${ruta}.${clave}` : clave;
    if (clave === "sede") {
      // S15 · la sede es de la campaña: se declara una sola vez, en el plan.
      error(
        "SEDE_EN_CONJUNTO",
        destino,
        `"sede" es de la campaña (S15): se declara una sola vez en el plan, al mismo nivel que clinica`,
      );
    } else if (clave === "nombre" && mensajeDeNombre !== undefined) {
      error(mensajeDeNombre.codigo, destino, mensajeDeNombre.mensaje);
    } else if (CLAVES_UBICACION.includes(clave)) {
      error(
        "UBICACION_FUERA_DEL_ESTANDAR",
        destino,
        `"${clave}" es una ubicación del estándar (S3/S4): el plan no puede declararla`,
      );
    } else if (CLAVES_ESTANDAR.includes(clave)) {
      error(
        "FUERA_DEL_ESTANDAR",
        destino,
        `"${clave}" es un valor del estándar (S14): el plan no puede redefinirlo`,
      );
    } else {
      error("CAMPO_DESCONOCIDO", destino, `"${clave}" no existe en el esquema del plan`);
    }
  }
}

function sedeDe(contrato, sede) {
  if (!esObjeto(contrato) || !esObjeto(contrato.sedes)) return undefined;
  return esObjeto(contrato.sedes[sede]) ? contrato.sedes[sede] : undefined;
}

/** Comparación tolerante a espacios y mayúsculas, y a nada más (S8/S16). */
const normalizar = (valor) => String(valor).replace(/\s+/g, " ").trim().toLowerCase();

/**
 * S17 · clínica corta, diccionario de motivos y canal: sin esto no hay nombre
 * derivado, así que se rechaza antes de intentar componerlo.
 */
function validarNombreDerivado(plan, estandar, contrato, sedeDeCampana, error) {
  const delEstandar = esObjeto(estandar.nombre) ? estandar.nombre : undefined;
  // S17 · la landing es de la campaña: la que declara el plan o, si no declara
  // ninguna, la de la sede. Se valida la que manda en el nombre y en el link.
  if (plan.landing !== undefined) {
    const landing = plan.landing;
    if (!noVacio(landing) || !/^\/[^\s]*$/.test(String(landing).trim())) {
      error(
        "LANDING_INVALIDA",
        "landing",
        `landing "${landing}": tiene que ser una ruta de la sede, con barra inicial y sin espacios (/imp) — la landing de la sede es "${sedeDeCampana?.landing ?? "(sin landing)"}"`,
      );
    }
  }
  const landingDeLaCampana = landingDePlan(plan, contrato, plan.sede);
  // De dónde sale la landing que manda: el plan o la sede (el dato que el dueño
  // tiene que tocar si la queja es el MOTIVO).
  const rutaLanding = plan.landing !== undefined ? "landing" : "sede";
  if (!esObjeto(delEstandar) || !esObjeto(delEstandar.motivos)) {
    error(
      "ESTANDAR_SIN_MOTIVOS",
      "estandar.nombre",
      "el estándar no trae el diccionario nombre.motivos (landing → MOTIVO): sin él no se puede derivar el nombre (S17)",
    );
  } else if (!noVacio(landingDeLaCampana)) {
    error(
      "MOTIVO_DESCONOCIDO",
      rutaLanding,
      `la campaña no tiene landing: ni el plan ni la sede "${plan.sede}" la declaran, y el MOTIVO del nombre no se inventa (S17)`,
    );
  } else if (motivoDeLanding(estandar, landingDeLaCampana) === undefined) {
    error(
      "MOTIVO_DESCONOCIDO",
      rutaLanding,
      `la landing "${landingDeLaCampana}" de la campaña (sede "${plan.sede}") no está en el diccionario nombre.motivos del estándar: el MOTIVO del nombre no se inventa (S17)`,
    );
  }

  if (esObjeto(contrato) && !noVacio(contrato.nombre_corto)) {
    error(
      "CONTRATO_SIN_NOMBRE_CORTO",
      "contrato.nombre_corto",
      `el contrato de "${contrato.slug ?? plan.clinica}" no tiene nombre_corto: sin él no hay CLÍNICA en el nombre (S17)`,
    );
  }

  if (plan.canal !== undefined) {
    const canal = plan.canal;
    if (!noVacio(canal) || !/^[A-Za-z0-9]+$/.test(String(canal).trim())) {
      error(
        "CANAL_INVALIDO",
        "canal",
        `canal "${canal}": una sola palabra sin espacios (LANDING, WHATSAPP…); el nombre se compone con ella`,
      );
    }
  }
}

/**
 * S15 · una campaña es de una sede: la sede del plan manda para todo.
 * @returns {any | null} la sede del contrato, o null si el plan no tiene una válida
 */
function validarSedeDeCampana(plan, contrato, error) {
  const sede = plan.sede;
  if (!noVacio(sede)) {
    error(
      "SEDE_AUSENTE",
      "sede",
      "el plan necesita la sede de la campaña (S15): de acá salen la geografía, la landing y el cierre del texto",
    );
    return null;
  }
  const datos = sedeDe(contrato, sede);
  if (!datos) {
    error("SEDE_INEXISTENTE", "sede", `la sede "${sede}" no existe en el contrato de la clínica`);
    return null;
  }
  if (!noVacio(datos.landing)) {
    error(
      "CONTRATO_SEDE_SIN_LANDING",
      "sede",
      `la sede "${sede}" no tiene landing en el contrato: el creativo no tiene destino`,
    );
  }
  if (!noVacio(datos.direccion)) {
    error(
      "CONTRATO_SEDE_SIN_DIRECCION",
      "sede",
      `la sede "${sede}" no tiene dirección en el contrato: el texto principal cierra con ella (S8)`,
    );
  }
  return datos;
}

/**
 * S16 · el texto principal cierra con la dirección de la sede del plan y no
 * promete nada que la landing no sostenga.
 */
function validarTextoPrincipal(texto, direccion, ruta, error) {
  const normalizado = normalizar(texto);
  const prohibida = PROMESAS_PROHIBIDAS.find((promesa) => normalizado.includes(normalizar(promesa)));
  if (prohibida !== undefined) {
    error(
      "TEXTO_CON_PROMESA_PROHIBIDA",
      ruta,
      `el texto principal promete "${prohibida}": la landing no lo sostiene y el validador no la lee, así que se rechaza siempre`,
    );
  }
  if (noVacio(direccion) && !normalizado.endsWith(normalizar(direccion))) {
    error(
      "TEXTO_SIN_DIRECCION",
      ruta,
      `el texto principal tiene que terminar con la dirección de la sede del plan: "${direccion}" (S8)`,
    );
  }
}

function validarGeolocalizacion(geo, ruta, sedeDeCampana, error) {
  if (geo === undefined) {
    error(
      "GEOLOCALIZACION_AUSENTE",
      ruta,
      "falta la geolocalización: no está estandarizada, la define cada plan (S10)",
    );
    return;
  }
  if (!esObjeto(geo)) {
    error("GEOLOCALIZACION_INVALIDA", ruta, "la geolocalización no es un objeto");
    return;
  }
  revisarClaves(geo, ruta, CLAVES_GEO, error);
  if (!TIPOS_GEO.includes(geo.tipo)) {
    error(
      "GEOLOCALIZACION_INVALIDA",
      `${ruta}.tipo`,
      `tipo "${geo.tipo}": sólo ${TIPOS_GEO.join("/")} tiene traducción definida a la API`,
    );
    return;
  }
  const tipo = geo.tipo;
  // Los campos del otro tipo no se ignoran: se rechazan (S14). Las exclusiones
  // son la excepción: una ciudad, una comunidad o un pin se excluyen igual en
  // cualquier forma de inclusión.
  const COMPARTIDAS = ["excluir", "excluir_regiones", "excluir_puntos"];
  const PROPIAS_DEL_TIPO = CAMPOS_GEO[tipo];
  for (const otro of TIPOS_GEO.filter((t) => t !== tipo)) {
    for (const clave of CAMPOS_GEO[otro]) {
      if (COMPARTIDAS.includes(clave)) continue;
      // Un campo que también es de este tipo no es del otro: `ciudades` es la
      // lista de municipios y, en la mixta, también una de sus inclusiones.
      if (PROPIAS_DEL_TIPO.includes(clave)) continue;
      if (geo[clave] !== undefined) {
        error(
          "GEOLOCALIZACION_INVALIDA",
          `${ruta}.${clave}`,
          `"${clave}" no aplica a la geografía por ${tipo}`,
        );
      }
    }
  }
  // La sede ya está validada a nivel de plan (S15): acá sólo se comprueba que
  // el radio tenga de dónde salir. La ciudad la resuelve Meta.
  if (
    tipo === "radio" &&
    esObjeto(sedeDeCampana) &&
    (!esObjeto(sedeDeCampana.coordenadas) ||
      !Number.isFinite(sedeDeCampana.coordenadas.lat) ||
      !Number.isFinite(sedeDeCampana.coordenadas.lon))
  ) {
    error(
      "CONTRATO_SEDE_SIN_COORDENADAS",
      "sede",
      `la sede de la campaña no tiene coordenadas en el contrato: la geolocalización no se inventa`,
    );
  }
  // Las exclusiones valen para cualquier forma de inclusión: se validan una vez.
  if (geo.excluir !== undefined) validarListaCiudades(geo.excluir, ruta, "excluir", error);
  if (geo.excluir_regiones !== undefined) {
    validarListaCiudades(geo.excluir_regiones, ruta, "excluir_regiones", error);
  }
  if (geo.excluir_puntos !== undefined) validarPuntos(geo.excluir_puntos, ruta, "excluir_puntos", error);
  if (geo.tipos_ubicacion !== undefined) validarTiposUbicacion(geo.tipos_ubicacion, ruta, error);

  if (tipo === "radio") {
    if (typeof geo.radio_km !== "number" || !Number.isFinite(geo.radio_km) || geo.radio_km <= 0) {
      error(
        "GEOLOCALIZACION_INVALIDA",
        `${ruta}.radio_km`,
        `radio_km ${geo.radio_km}: tiene que ser un número mayor que 0`,
      );
    }
    return;
  }
  if (tipo === "radios") {
    validarPuntos(geo.puntos, ruta, "puntos", error);
    return;
  }
  if (tipo === "mixta") {
    const tieneCiudades = geo.ciudades !== undefined;
    const tienePuntos = geo.puntos !== undefined;
    if (!tieneCiudades && !tienePuntos) {
      error(
        "GEOLOCALIZACION_INVALIDA",
        ruta,
        "la geografía mixta necesita al menos una ciudad o un pin de inclusión",
      );
      return;
    }
    if (tieneCiudades) validarListaCiudades(geo.ciudades, ruta, "ciudades", error);
    if (tienePuntos) validarPuntos(geo.puntos, ruta, "puntos", error);
    return;
  }
  if (tipo === "ciudades") {
    validarListaCiudades(geo.ciudades, ruta, "ciudades", error);
    return;
  }
  // tipo ciudad · Meta segmenta por clave de ciudad con su propio radio.
  if (!noVacio(geo.clave)) {
    error(
      "GEOLOCALIZACION_INVALIDA",
      `${ruta}.clave`,
      "la geografía por ciudad necesita la clave de ciudad de Meta",
    );
  }
  if (!noVacio(geo.nombre)) {
    error(
      "GEOLOCALIZACION_INVALIDA",
      `${ruta}.nombre`,
      "la geografía por ciudad necesita el nombre de la ciudad",
    );
  }
  if (typeof geo.pais !== "string" || geo.pais.trim().length !== 2) {
    error(
      "GEOLOCALIZACION_INVALIDA",
      `${ruta}.pais`,
      `pais ${geo.pais}: el código ISO-3166 de dos letras (ES)`,
    );
  }
  if (
    typeof geo.radio_millas !== "number" ||
    !Number.isFinite(geo.radio_millas) ||
    geo.radio_millas <= 0
  ) {
    error(
      "GEOLOCALIZACION_INVALIDA",
      `${ruta}.radio_millas`,
      `radio_millas ${geo.radio_millas}: tiene que ser un número mayor que 0`,
    );
  }
}

/**
 * Varios municipios en un conjunto. Sin esto, un área de pueblos sólo se podía
 * aproximar con un círculo desde la sede, que se lleva por delante lo que el
 * dueño dejó fuera. Cada entrada exige su clave de Meta; el radio en millas es
 * opcional y, si falta, Meta usa el término municipal.
 */
function validarListaCiudades(lista, ruta, campo, error) {
  if (!Array.isArray(lista) || lista.length === 0) {
    error(
      "GEOLOCALIZACION_INVALIDA",
      `${ruta}.${campo}`,
      `"${campo}" necesita al menos una ciudad`,
    );
    return;
  }
  lista.forEach((ciudad, i) => {
    const sub = `${ruta}.${campo}[${i}]`;
    if (!esObjeto(ciudad)) {
      error("GEOLOCALIZACION_INVALIDA", sub, "cada ciudad es un objeto");
      return;
    }
    revisarClaves(ciudad, sub, CLAVES_CIUDAD, error);
    if (!noVacio(ciudad.clave)) {
      error("GEOLOCALIZACION_INVALIDA", `${sub}.clave`, "falta la clave de ciudad de Meta");
    }
    if (!noVacio(ciudad.nombre)) {
      error("GEOLOCALIZACION_INVALIDA", `${sub}.nombre`, "falta el nombre de la ciudad");
    }
    if (typeof ciudad.pais !== "string" || ciudad.pais.trim().length !== 2) {
      error(
        "GEOLOCALIZACION_INVALIDA",
        `${sub}.pais`,
        `pais ${ciudad.pais}: el código ISO-3166 de dos letras (ES)`,
      );
    }
    if (
      ciudad.radio_millas !== undefined &&
      (typeof ciudad.radio_millas !== "number" ||
        !Number.isFinite(ciudad.radio_millas) ||
        ciudad.radio_millas <= 0)
    ) {
      error(
        "GEOLOCALIZACION_INVALIDA",
        `${sub}.radio_millas`,
        `radio_millas ${ciudad.radio_millas}: tiene que ser un número mayor que 0`,
      );
    }
  });
}

/**
 * S10 · un pin es coordenadas + radio en una sola unidad. Sin esto, copiar la
 * geografía de una campaña viva en millas obligaba a inventar kilómetros.
 */
function validarPuntos(puntos, ruta, campo, error) {
  if (!Array.isArray(puntos) || puntos.length === 0) {
    error("GEOLOCALIZACION_INVALIDA", `${ruta}.${campo}`, `"${campo}" necesita al menos un punto`);
    return;
  }
  puntos.forEach((punto, i) => {
    const sub = `${ruta}.${campo}[${i}]`;
    if (!esObjeto(punto)) {
      error("GEOLOCALIZACION_INVALIDA", sub, "cada punto es un objeto");
      return;
    }
    revisarClaves(punto, sub, CLAVES_PUNTO, error);
    const okLat = typeof punto.lat === "number" && punto.lat >= -90 && punto.lat <= 90;
    const okLon = typeof punto.lon === "number" && punto.lon >= -180 && punto.lon <= 180;
    if (!okLat || !okLon) {
      error("GEOLOCALIZACION_INVALIDA", sub, "cada punto necesita lat y lon numéricos");
    }
    const unidades = ["radio_km", "radio_millas"].filter((clave) => punto[clave] !== undefined);
    if (unidades.length !== 1) {
      error(
        "GEOLOCALIZACION_INVALIDA",
        sub,
        "cada punto necesita su radio en UNA unidad: radio_km o radio_millas",
      );
      return;
    }
    const valor = punto[unidades[0]];
    if (typeof valor !== "number" || !Number.isFinite(valor) || valor <= 0) {
      error(
        "GEOLOCALIZACION_INVALIDA",
        `${sub}.${unidades[0]}`,
        `${unidades[0]} ${valor}: tiene que ser un número mayor que 0`,
      );
    }
  });
}

/** S10 · `location_types` es un diccionario cerrado: la API devuelve estos tres. */
function validarTiposUbicacion(tipos, ruta, error) {
  const sub = `${ruta}.tipos_ubicacion`;
  if (!Array.isArray(tipos) || tipos.length === 0) {
    error("GEOLOCALIZACION_INVALIDA", sub, "tipos_ubicacion necesita al menos un tipo");
    return;
  }
  for (const tipo of tipos) {
    if (!TIPOS_UBICACION.includes(tipo)) {
      error(
        "GEOLOCALIZACION_INVALIDA",
        sub,
        `tipo de ubicación "${tipo}": sólo ${TIPOS_UBICACION.join("/")}`,
      );
    }
  }
}

function validarPresupuesto(presupuesto, ruta, error) {
  if (presupuesto === undefined) return;
  if (!esObjeto(presupuesto)) {
    error("PRESUPUESTO_INVALIDO", ruta, "el presupuesto no es un objeto");
    return;
  }
  revisarClaves(presupuesto, ruta, CLAVES_PRESUPUESTO, error);
  if (presupuesto.tipo !== "diario") {
    error(
      "PRESUPUESTO_TIPO_INVALIDO",
      `${ruta}.tipo`,
      `tipo "${presupuesto.tipo}": sólo diario; el presupuesto total necesita fecha de fin y el estándar no la define`,
    );
  }
  if (
    typeof presupuesto.importe !== "number" ||
    !Number.isFinite(presupuesto.importe) ||
    presupuesto.importe <= 0
  ) {
    error(
      "PRESUPUESTO_INVALIDO",
      `${ruta}.importe`,
      `importe ${presupuesto.importe}: tiene que ser un número mayor que 0`,
    );
  }
  if (presupuesto.moneda !== "EUR") {
    error(
      "MONEDA_NO_SOPORTADA",
      `${ruta}.moneda`,
      `moneda "${presupuesto.moneda}": las cuentas de las clínicas son EUR`,
    );
  }
}

/**
 * @param {{ plan: any, estandar: any, contrato: any }} documentos
 * @param {{
 *   ejecutar?: boolean,
 *   preparar?: boolean,
 *   existeArchivo?: (ruta: string) => boolean,
 * }} modo
 *   `ejecutar` es la ejecución real (--execute): ahí hace falta un vídeo que
 *   Meta pueda usar, ya sea `video_id` (ya subido) o `video_archivo` (se sube
 *   al ejecutar). En seco ambos son opcionales: el plan puede circular antes de
 *   tener el vídeo subido.
 *   `preparar` es el pedido de `--preparar` (S19): todavía no hay `video_id` ni
 *   textos, así que `video_url` está permitido y el título y el texto principal
 *   se piden (no se exigen). Un plan normal los exige, también en seco.
 *   `existeArchivo` lo inyecta quien llama (el validador no toca el disco): sólo
 *   se usa al ejecutar, para no subir un archivo que no está.
 * @returns {Array<{ codigo: string, ruta: string, mensaje: string }>}
 */
export function validarPlan(
  { plan, estandar, contrato } = {},
  { ejecutar = false, preparar = false, existeArchivo } = {},
) {
  const errores = [];
  const error = (codigo, ruta, mensaje) => errores.push({ codigo, ruta, mensaje });

  if (!esObjeto(plan)) {
    error("PLAN_INVALIDO", "", "el plan no es un objeto YAML");
    return errores;
  }
  if (!esObjeto(estandar)) {
    error("ESTANDAR_INVALIDO", "", "falta el estándar: sin estándar no hay campaña (S14)");
    return errores;
  }

  revisarClaves(plan, "", CLAVES_PLAN, error, {
    codigo: "NOMBRE_EN_PLAN",
    mensaje: NOMBRE_EN_PLAN,
  });

  if (plan.version !== 1) {
    error("VERSION_NO_SOPORTADA", "version", `version ${plan.version}: el ejecutor entiende la 1`);
  }

  // Clínica y contrato: el píxel, la página y las sedes salen de acá (S2).
  const slug = plan.clinica;
  if (!noVacio(slug)) {
    error("CLINICA_INEXISTENTE", "clinica", "el plan no dice a qué clínica pertenece");
  } else if (!esObjeto(contrato)) {
    error(
      "CLINICA_INEXISTENTE",
      "clinica",
      `no hay contrato para la clínica "${slug}" (campaigns/clinicas/${slug}.yaml)`,
    );
  } else if (contrato.slug !== slug) {
    error(
      "CONTRATO_NO_COINCIDE",
      "clinica",
      `el contrato es de "${contrato.slug}" y el plan es de "${slug}"`,
    );
  }
  if (esObjeto(contrato)) {
    const meta = esObjeto(contrato.meta) ? contrato.meta : {};
    if (!noVacio(meta.pixel)) {
      error("CONTRATO_PIXEL_AUSENTE", "contrato.meta.pixel", `el contrato de "${slug}" no tiene píxel`);
    }
    if (!noVacio(meta.pagina)) {
      error(
        "CONTRATO_PAGINA_AUSENTE",
        "contrato.meta.pagina",
        `el contrato de "${slug}" no tiene página`,
      );
    }
    if (!noVacio(meta.dominio)) {
      error(
        "CONTRATO_DOMINIO_AUSENTE",
        "contrato.meta.dominio",
        `el contrato de "${slug}" no tiene dominio: el creativo no tiene a dónde apuntar`,
      );
    }
  }

  // S15 · la sede es de la campaña: de acá salen la geografía, la landing y el
  // cierre del texto de todos los anuncios. El conjunto no puede declarar otra.
  const sedeDeCampana = esObjeto(contrato) ? validarSedeDeCampana(plan, contrato, error) : null;
  validarNombreDerivado(plan, estandar, contrato, sedeDeCampana, error);
  const direccionDeLaSede = esObjeto(sedeDeCampana) ? sedeDeCampana.direccion : undefined;

  // Estructura y presupuesto (S1, S12: no hay híbrido).
  const estructura = plan.estructura;
  if (!ESTRUCTURAS.includes(estructura)) {
    error(
      "ESTRUCTURA_INVALIDA",
      "estructura",
      `estructura "${estructura}" fuera de ${ESTRUCTURAS.join("/")}: no hay híbrido (S12)`,
    );
  }
  const tieneCampana = plan.presupuesto_campana !== undefined;
  const tieneConjunto = plan.presupuesto_conjunto !== undefined;
  if (estructura === "CBO") {
    if (tieneConjunto) {
      error(
        "PRESUPUESTO_CBO_EN_CONJUNTO",
        "presupuesto_conjunto",
        "CBO lleva el presupuesto en la campaña, no en cada conjunto (S1)",
      );
    }
    if (!tieneCampana) {
      error("PRESUPUESTO_AUSENTE", "presupuesto_campana", "CBO necesita presupuesto de campaña");
    }
  } else if (estructura === "ABO") {
    if (tieneCampana) {
      error(
        "PRESUPUESTO_ABO_EN_CAMPANA",
        "presupuesto_campana",
        "ABO lleva el presupuesto en cada conjunto, no en la campaña (S1)",
      );
    }
    if (!tieneConjunto) {
      error("PRESUPUESTO_AUSENTE", "presupuesto_conjunto", "ABO necesita presupuesto por conjunto");
    }
  }
  validarPresupuesto(plan.presupuesto_campana, "presupuesto_campana", error);
  validarPresupuesto(plan.presupuesto_conjunto, "presupuesto_conjunto", error);

  // Conjuntos y anuncios (S13: la forma la dice el plan; S7: un ángulo por anuncio).
  const conjuntos = plan.conjuntos;
  if (!Array.isArray(conjuntos) || conjuntos.length === 0) {
    error("SIN_CONJUNTOS", "conjuntos", "el plan necesita al menos un conjunto (S13)");
    return errores;
  }

  const angulos = new Map();
  conjuntos.forEach((conjunto, i) => {
    const ruta = `conjuntos[${i}]`;
    if (!esObjeto(conjunto)) {
      error("CONJUNTO_INVALIDO", ruta, "el conjunto no es un objeto");
      return;
    }
    revisarClaves(conjunto, ruta, CLAVES_CONJUNTO, error, {
      codigo: "NOMBRE_EN_CONJUNTO",
      mensaje: NOMBRE_EN_CONJUNTO,
    });
    validarGeolocalizacion(conjunto.geolocalizacion, `${ruta}.geolocalizacion`, sedeDeCampana, error);

    const anuncios = conjunto.anuncios;
    if (!Array.isArray(anuncios) || anuncios.length === 0) {
      error(
        "CONJUNTO_SIN_ANUNCIOS",
        `${ruta}.anuncios`,
        "el conjunto no tiene anuncios: no se crea un conjunto vacío (S12/S13)",
      );
      return;
    }
    anuncios.forEach((anuncio, j) => {
      const rutaAnuncio = `${ruta}.anuncios[${j}]`;
      if (!esObjeto(anuncio)) {
        error("ANUNCIO_INVALIDO", rutaAnuncio, "el anuncio no es un objeto");
        return;
      }
      revisarClaves(
        anuncio,
        rutaAnuncio,
        preparar ? [...CLAVES_ANUNCIO, ...CLAVES_ANUNCIO_PREPARAR] : CLAVES_ANUNCIO,
        error,
      );
      // Una pieza es imagen o vídeo, nunca las dos: el anuncio de imagen usa
      // `link_data` con la imagen y no lleva `video` ni ninguna de sus fuentes.
      const esImagen = anuncio.imagen_archivo !== undefined || anuncio.imagen_hash !== undefined;
      if (esImagen) {
        const deVideo = ["video", "video_id", "video_archivo", "video_url"].filter(
          (clave) => anuncio[clave] !== undefined,
        );
        if (deVideo.length > 0) {
          error(
            "ANUNCIO_IMAGEN_CON_VIDEO",
            `${rutaAnuncio}.imagen_hash`,
            `el anuncio declara imagen y ${deVideo.join(", ")}: es imagen o vídeo, no las dos cosas`,
          );
        } else if (anuncio.imagen_hash !== undefined && anuncio.imagen_archivo !== undefined) {
          error(
            "IMAGEN_AMBIGUA",
            `${rutaAnuncio}.imagen_archivo`,
            "el anuncio declara imagen_hash e imagen_archivo: o una ya subida o una local, no las dos",
          );
        } else if (anuncio.imagen_hash !== undefined) {
          if (!/^[0-9a-f]{32}$/i.test(String(anuncio.imagen_hash))) {
            error(
              "IMAGEN_HASH_INVALIDO",
              `${rutaAnuncio}.imagen_hash`,
              `imagen_hash "${anuncio.imagen_hash}": son los 32 caracteres hex que devuelve adimages`,
            );
          }
        } else if (typeof anuncio.imagen_archivo !== "string" || anuncio.imagen_archivo.trim() === "") {
          error(
            "IMAGEN_ARCHIVO_INVALIDO",
            `${rutaAnuncio}.imagen_archivo`,
            "imagen_archivo: la ruta local de la imagen (por ejemplo creativos/salud.png)",
          );
        } else if (ejecutar && typeof existeArchivo === "function" && !existeArchivo(anuncio.imagen_archivo)) {
          error(
            "IMAGEN_ARCHIVO_INEXISTENTE",
            `${rutaAnuncio}.imagen_archivo`,
            `no existe la imagen ${anuncio.imagen_archivo}: sin archivo no hay nada que subir`,
          );
        }
      } else {
      // En preparación el nombre del vídeo se deduce del archivo o del enlace:
      // pedirlo a mano es justo el trabajo que este modo viene a quitar.
      const tieneFuente = noVacio(anuncio.video_archivo) || noVacio(anuncio.video_url);
      if (!noVacio(anuncio.video) && !(preparar && tieneFuente)) {
        error("ANUNCIO_SIN_VIDEO", `${rutaAnuncio}.video`, "el anuncio no referencia vídeo");
      }
      // El vídeo: ya está subido (`video_id`), se sube al ejecutar
      // (`video_archivo`) o se baja antes de preparar (`video_url`). Son
      // excluyentes; al ejecutar una de las dos primeras es obligatoria porque el
      // nombre del vídeo (GL_6) no sirve para la API.
      const fuentes = ["video_id", "video_archivo", "video_url"].filter(
        (clave) => anuncio[clave] !== undefined,
      );
      // `video_id` manda: si el vídeo ya está subido no se vuelve a subir, y la
      // ruta local se conserva sólo para poder transcribir después. Lo ambiguo
      // de verdad son dos orígenes sin id: archivo y enlace a la vez.
      if (fuentes.length > 1 && anuncio.video_id === undefined) {
        error(
          "VIDEO_AMBIGUO",
          `${rutaAnuncio}.${fuentes[1]}`,
          `el anuncio declara ${fuentes.join(" y ")}: o archivo local o enlace, no los dos`,
        );
      } else if (anuncio.video_id !== undefined) {
        if (!/^\d+$/.test(String(anuncio.video_id))) {
          error(
            "VIDEO_ID_INVALIDO",
            `${rutaAnuncio}.video_id`,
            `video_id "${anuncio.video_id}": tiene que ser el id numérico del vídeo en la cuenta`,
          );
        }
      } else if (anuncio.video_archivo !== undefined) {
        if (typeof anuncio.video_archivo !== "string" || anuncio.video_archivo.trim() === "") {
          error(
            "VIDEO_ARCHIVO_INVALIDO",
            `${rutaAnuncio}.video_archivo`,
            "video_archivo: la ruta local del vídeo (por ejemplo videos/gl6.mp4)",
          );
        } else if (ejecutar && typeof existeArchivo === "function" && !existeArchivo(anuncio.video_archivo)) {
          error(
            "VIDEO_ARCHIVO_INEXISTENTE",
            `${rutaAnuncio}.video_archivo`,
            `no existe el vídeo ${anuncio.video_archivo}: sin archivo no hay nada que subir`,
          );
        }
      } else if (anuncio.video_url !== undefined) {
        let url = null;
        try {
          url = new URL(String(anuncio.video_url));
        } catch {
          url = null;
        }
        if (url === null || !["http:", "https:"].includes(url.protocol)) {
          error(
            "VIDEO_URL_INVALIDA",
            `${rutaAnuncio}.video_url`,
            `video_url "${anuncio.video_url}": tiene que ser un enlace http(s) al vídeo`,
          );
        }
      } else if (preparar) {
        error(
          "ANUNCIO_SIN_FUENTE",
          `${rutaAnuncio}.video_archivo`,
          "el anuncio no dice de dónde sale el vídeo: video_id (ya subido), video_archivo (local) o video_url (enlace)",
        );
      } else if (ejecutar) {
        error(
          "ANUNCIO_SIN_VIDEO_ID",
          `${rutaAnuncio}.video_id`,
          "sin video_id ni video_archivo no hay vídeo que Meta pueda usar (agregá uno antes de --execute)",
        );
      }
      }
      // S7 · un ángulo por anuncio. En un pedido de preparación todavía no está:
      // lo propone `--preparar` a partir del nombre del vídeo.
      if (!noVacio(anuncio.angulo)) {
        if (!preparar) {
          error(
            "ANUNCIO_SIN_ANGULO",
            `${rutaAnuncio}.angulo`,
            "el anuncio no dice su ángulo (S7: cada anuncio va con un ángulo)",
          );
        }
      } else {
        const previo = angulos.get(anuncio.angulo);
        if (previo) {
          error(
            "ANGULO_REPETIDO",
            `${rutaAnuncio}.angulo`,
            `ángulo "${anuncio.angulo}" repetido: ya lo usa ${previo}`,
          );
        } else {
          angulos.set(anuncio.angulo, rutaAnuncio);
        }
      }
      // S16 · el texto viaja en el plan: sin título ni texto principal el
      // anuncio se crea mudo, así que es error en seco y al ejecutar. Un pedido
      // de preparación es la excepción: los textos los escribe el modelo después.
      if (!noVacio(anuncio.titulo)) {
        if (!preparar) {
          error(
            "ANUNCIO_SIN_TITULO",
            `${rutaAnuncio}.titulo`,
            "el anuncio necesita título (S7/S16): lo escribe el modelo desde la transcripción y sin él el creativo sale mudo",
          );
        }
      }
      if (!noVacio(anuncio.texto_principal)) {
        if (!preparar) {
          error(
            "ANUNCIO_SIN_TEXTO",
            `${rutaAnuncio}.texto_principal`,
            "el anuncio necesita texto principal (S8/S16): lo escribe el modelo desde la transcripción y sin él el creativo sale mudo",
          );
        }
      } else {
        validarTextoPrincipal(
          anuncio.texto_principal,
          direccionDeLaSede,
          `${rutaAnuncio}.texto_principal`,
          error,
        );
      }
      if (noVacio(anuncio.titulo) && noVacio(anuncio.texto_principal)) {
        const primeraLinea = String(anuncio.texto_principal).split(/\r?\n/)[0];
        if (normalizar(anuncio.titulo) === normalizar(primeraLinea)) {
          error(
            "TITULO_IGUAL_AL_TEXTO",
            `${rutaAnuncio}.titulo`,
            "el título no puede ser la primera línea del texto principal: el creativo repetiría lo mismo",
          );
        }
      }
    });
  });

  return errores;
}
