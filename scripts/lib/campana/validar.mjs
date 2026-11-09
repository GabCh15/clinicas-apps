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

/** Claves que el plan sí puede declarar (todo lo demás es un error). */
const CLAVES_PLAN = [
  "version",
  "nombre",
  "clinica",
  "estructura",
  "presupuesto_campana",
  "presupuesto_conjunto",
  "conjuntos",
];
const CLAVES_PRESUPUESTO = ["tipo", "importe", "moneda"];
const CLAVES_CONJUNTO = ["nombre", "geolocalizacion", "anuncios"];
const CLAVES_GEO = [
  "tipo",
  "sede",
  "radio_km",
  "clave",
  "nombre",
  "pais",
  "radio_millas",
];
const CLAVES_ANUNCIO = ["video", "video_id", "video_archivo", "angulo", "sede"];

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

/** Tipos de geolocalización con traducción definida a la API. */
const TIPOS_GEO = ["radio", "ciudad"];

/**
 * Campos propios de cada tipo de geografía: los de un tipo no aplican al otro
 * (S14: no se ignoran en silencio, se rechazan).
 */
const CAMPOS_GEO = {
  radio: ["radio_km"],
  ciudad: ["clave", "nombre", "pais", "radio_millas"],
};

function revisarClaves(objeto, ruta, permitidas, error) {
  for (const clave of Object.keys(objeto)) {
    if (permitidas.includes(clave)) continue;
    const destino = ruta ? `${ruta}.${clave}` : clave;
    if (CLAVES_UBICACION.includes(clave)) {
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

/**
 * La sede sale del contrato de la clínica: si no existe, o no tiene
 * coordenadas / landing, no se inventa nada.
 */
function revisarSede(sede, ruta, contrato, error, { coordenadas }) {
  const datos = sedeDe(contrato, sede);
  if (!datos) {
    error("SEDE_INEXISTENTE", ruta, `la sede "${sede}" no existe en el contrato de la clínica`);
    return;
  }
  const coords = datos.coordenadas;
  if (
    coordenadas &&
    (!esObjeto(coords) || !Number.isFinite(coords.lat) || !Number.isFinite(coords.lon))
  ) {
    error(
      "CONTRATO_SEDE_SIN_COORDENADAS",
      ruta,
      `la sede "${sede}" no tiene coordenadas en el contrato: la geolocalización no se inventa`,
    );
  }
  if (!noVacio(datos.landing)) {
    error(
      "CONTRATO_SEDE_SIN_LANDING",
      ruta,
      `la sede "${sede}" no tiene landing en el contrato: el creativo no tiene destino`,
    );
  }
}

function validarGeolocalizacion(geo, ruta, contrato, error) {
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
  // Los campos del otro tipo no se ignoran: se rechazan (S14).
  for (const otro of TIPOS_GEO.filter((t) => t !== tipo)) {
    for (const clave of CAMPOS_GEO[otro]) {
      if (geo[clave] !== undefined) {
        error(
          "GEOLOCALIZACION_INVALIDA",
          `${ruta}.${clave}`,
          `"${clave}" no aplica a la geografía por ${tipo}`,
        );
      }
    }
  }
  if (!noVacio(geo.sede)) {
    error(
      "GEOLOCALIZACION_INVALIDA",
      `${ruta}.sede`,
      "la geolocalización necesita la sede del contrato de la que salen las coordenadas y la landing",
    );
  } else {
    // Las coordenadas sólo hacen falta para el radio: la ciudad las resuelve Meta.
    revisarSede(geo.sede, `${ruta}.sede`, contrato, error, { coordenadas: tipo === "radio" });
  }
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
 * @param {{ ejecutar?: boolean, existeArchivo?: (ruta: string) => boolean }} modo
 *   `ejecutar` es la ejecución real (--execute): ahí hace falta un vídeo que
 *   Meta pueda usar, ya sea `video_id` (ya subido) o `video_archivo` (se sube
 *   al ejecutar). En seco ambos son opcionales: el plan puede circular antes de
 *   tener el vídeo subido.
 *   `existeArchivo` lo inyecta quien llama (el validador no toca el disco): sólo
 *   se usa al ejecutar, para no subir un archivo que no está.
 * @returns {Array<{ codigo: string, ruta: string, mensaje: string }>}
 */
export function validarPlan({ plan, estandar, contrato } = {}, { ejecutar = false, existeArchivo } = {}) {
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

  revisarClaves(plan, "", CLAVES_PLAN, error);

  if (plan.version !== 1) {
    error("VERSION_NO_SOPORTADA", "version", `version ${plan.version}: el ejecutor entiende la 1`);
  }
  if (!noVacio(plan.nombre)) {
    error("PLAN_SIN_NOMBRE", "nombre", "el plan necesita el nombre de la campaña");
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
    revisarClaves(conjunto, ruta, CLAVES_CONJUNTO, error);
    if (!noVacio(conjunto.nombre)) {
      error("CONJUNTO_SIN_NOMBRE", `${ruta}.nombre`, "el conjunto necesita nombre");
    }
    validarGeolocalizacion(conjunto.geolocalizacion, `${ruta}.geolocalizacion`, contrato, error);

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
      revisarClaves(anuncio, rutaAnuncio, CLAVES_ANUNCIO, error);
      if (!noVacio(anuncio.video)) {
        error("ANUNCIO_SIN_VIDEO", `${rutaAnuncio}.video`, "el anuncio no referencia vídeo");
      }
      // El vídeo: o ya está subido (`video_id`) o se sube al ejecutar
      // (`video_archivo`). Las dos formas son excluyentes y, al ejecutar, una
      // de las dos es obligatoria: el nombre del vídeo (GL_6) no sirve para la API.
      const tieneId = anuncio.video_id !== undefined;
      const tieneArchivo = anuncio.video_archivo !== undefined;
      if (tieneId && tieneArchivo) {
        error(
          "VIDEO_AMBIGUO",
          `${rutaAnuncio}.video_archivo`,
          `el anuncio declara video_id y video_archivo: es uno u otro, no los dos`,
        );
      } else if (tieneId) {
        if (!/^\d+$/.test(String(anuncio.video_id))) {
          error(
            "VIDEO_ID_INVALIDO",
            `${rutaAnuncio}.video_id`,
            `video_id "${anuncio.video_id}": tiene que ser el id numérico del vídeo en la cuenta`,
          );
        }
      } else if (tieneArchivo) {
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
      } else if (ejecutar) {
        error(
          "ANUNCIO_SIN_VIDEO_ID",
          `${rutaAnuncio}.video_id`,
          "sin video_id ni video_archivo no hay vídeo que Meta pueda usar (agregá uno antes de --execute)",
        );
      }
      if (!noVacio(anuncio.angulo)) {
        error(
          "ANUNCIO_SIN_ANGULO",
          `${rutaAnuncio}.angulo`,
          "el anuncio no dice su ángulo (S7: cada anuncio va con un ángulo)",
        );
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
      if (anuncio.sede !== undefined) {
        revisarSede(anuncio.sede, `${rutaAnuncio}.sede`, contrato, error, { coordenadas: false });
      }
    });
  });

  return errores;
}
