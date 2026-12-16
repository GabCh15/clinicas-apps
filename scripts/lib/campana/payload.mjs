/**
 * Ejecutor en seco (T3): arma el payload EXACTO que se enviaría a la API de
 * Meta, sin llamar a la red. Es una función pura sobre plan + estándar +
 * contrato, así que el mismo código sirve para el dry-run y, en T4, para la
 * ejecución real.
 *
 * Todo lo que viene del estándar se copia tal cual (S14): el ejecutor traduce
 * nombres y unidades, no decide nada. Lo que viene del plan es sólo lo variable
 * (S13).
 */

import { aTexto, aUnidadesMenores, esObjeto, noVacio } from "./util.mjs";
import { derivarNombres, landingDePlan, nombreDeAnuncio } from "./nombre.mjs";

/**
 * S2 · "Ubicación de la conversión: Sitio Web · Pixel · Evento user_lead".
 * El estándar no trae el objetivo de la campaña: sitio web + píxel + user_lead es
 * el objetivo de clientes potenciales de Meta. El objetivo del conjunto
 * (optimization_goal) y su evento sí van declarados en el estándar tal cual.
 */
const OBJETIVO = "OUTCOME_LEADS";

/** S9 · "ambos sexos". Meta codifica 1 = hombre, 2 = mujer. */
const GENEROS = { todos: [1, 2], hombres: [1], mujeres: [2] };

/** S10 · únicos tipos de geolocalización con traducción definida. */
const GEO_API = { radio: "kilometer" };

/**
 * Plataformas del payload: las del estándar más las que tengan posiciones
 * declaradas. Audience Network entra por S4 ("Apps and sites" va aunque la UI
 * la muestre sin marcar).
 */
function plataformasDeApi(estandar) {
  const conjunto = estandar.conjunto;
  const plataformas = [];
  for (const [plataforma, clavePosiciones] of [
    ["facebook", "facebook_positions"],
    ["instagram", "instagram_positions"],
    ["audience_network", "audience_network_positions"],
  ]) {
    const posiciones = Array.isArray(conjunto[clavePosiciones]) ? conjunto[clavePosiciones] : [];
    const listada = Array.isArray(conjunto.plataformas) && conjunto.plataformas.includes(plataforma);
    if (listada || posiciones.length > 0) plataformas.push(plataforma);
  }
  return plataformas;
}

/**
 * S10 · la geografía sale del plan, y la sede que la ancla es la de la campaña
 * (S15): el conjunto sólo aporta el tipo y el radio.
 */
function ciudadesDeApi(lista) {
  return lista.map((ciudad) => {
    const entrada = { key: aTexto(ciudad.clave), name: ciudad.nombre, country: ciudad.pais };
    if (ciudad.radio_millas !== undefined) {
      entrada.radius = ciudad.radio_millas;
      entrada.distance_unit = "mile";
    }
    return entrada;
  });
}

/**
 * S10 · un pin lleva su radio en la unidad que declara el plan. Copiar la
 * geografía de una campaña viva no puede obligar a convertir millas a
 * kilómetros: `distance_unit` viaja tal cual.
 */
function puntosDeApi(puntos) {
  return puntos.map((punto) =>
    punto.radio_millas !== undefined
      ? {
          latitude: punto.lat,
          longitude: punto.lon,
          radius: punto.radio_millas,
          distance_unit: "mile",
        }
      : {
          latitude: punto.lat,
          longitude: punto.lon,
          radius: punto.radio_km,
          distance_unit: "kilometer",
        },
  );
}

function geoDeApi(geo, contrato, sedeDeCampana) {
  const geoLoc = geoPorTipo(geo, contrato, sedeDeCampana);
  // S10 · `location_types` (home/recent/frequently_in) lo devuelve la campaña
  // viva y sin él la audiencia no es la misma. Si el plan lo declara, viaja.
  if (Array.isArray(geo.tipos_ubicacion) && geo.tipos_ubicacion.length > 0) {
    geoLoc.location_types = [...geo.tipos_ubicacion];
  }
  return geoLoc;
}

function geoPorTipo(geo, contrato, sedeDeCampana) {
  // S10 · ciudad de Meta: la clave y el radio en millas los declara el plan; acá
  // sólo se traducen al shape de la API (es lo que devuelve la campaña viva).
  if (geo.tipo === "ciudad") {
    return {
      cities: [
        {
          key: aTexto(geo.clave),
          name: geo.nombre,
          country: geo.pais,
          radius: geo.radio_millas,
          distance_unit: "mile",
        },
      ],
    };
  }
  // Varios municipios: una entrada por ciudad. Sin radio_millas no se manda
  // radio, y Meta usa el término municipal de cada una.
  if (geo.tipo === "radios") {
    return { custom_locations: puntosDeApi(geo.puntos) };
  }
  // Ciudad y pines en el mismo conjunto: las dos inclusiones viajan juntas.
  if (geo.tipo === "mixta") {
    const geoLoc = {};
    if (Array.isArray(geo.ciudades) && geo.ciudades.length > 0) {
      geoLoc.cities = ciudadesDeApi(geo.ciudades);
    }
    if (Array.isArray(geo.puntos) && geo.puntos.length > 0) {
      geoLoc.custom_locations = puntosDeApi(geo.puntos);
    }
    return geoLoc;
  }
  if (geo.tipo === "ciudades") {
    return { cities: ciudadesDeApi(geo.ciudades) };
  }
  const unidad = GEO_API[geo.tipo];
  if (!unidad) throw new Error(`geolocalización "${geo.tipo}" sin traducción a la API`);
  const sede = esObjeto(contrato.sedes) ? contrato.sedes[sedeDeCampana] : undefined;
  if (!esObjeto(sede) || !esObjeto(sede.coordenadas)) {
    throw new Error(`la sede "${sedeDeCampana}" no tiene coordenadas en el contrato`);
  }
  return {
    custom_locations: [
      {
        latitude: sede.coordenadas.lat,
        longitude: sede.coordenadas.lon,
        radius: geo.radio_km,
        distance_unit: unidad,
      },
    ],
  };
}

/** El creativo apunta a la landing de la campaña, sobre el dominio del contrato. */
function enlaceDeLanding(contrato, landing) {
  if (!noVacio(landing) || !noVacio(contrato.meta?.dominio)) {
    throw new Error(`la campaña no tiene landing (${landing ?? "sin landing"}) o el contrato no tiene dominio`);
  }
  return new URL(landing, `https://${contrato.meta.dominio}`).toString();
}

function generosDeApi(estandar) {
  const generos = GENEROS[estandar.conjunto.genero];
  if (!generos) {
    throw new Error(`el estándar declara genero "${estandar.conjunto.genero}" sin traducción a la API`);
  }
  return [...generos];
}

/**
 * @param {{ plan: any, estandar: any, contrato: any, fecha?: Date }} documentos
 *   Se espera un plan ya validado (validarPlan === []). `fecha` sólo cambia el
 *   PERIODO del nombre derivado (S17): la ejecución usa el reloj.
 */
export function construirPayload({ plan, estandar, contrato, fecha = new Date() }) {
  const campanaEstandar = estandar.campana;
  const conjuntoEstandar = estandar.conjunto;
  const anuncioEstandar = estandar.anuncio;
  // S15 · una sola sede manda para todo el plan: geografía, landing y texto.
  const sede = plan.sede;
  // S17 · la landing es de la campaña: la del plan o, si no la declara, la de la
  // sede. El nombre y el link del creativo salen de la misma, así que no pueden
  // desalinearse.
  const landing = landingDePlan(plan, contrato, sede);
  // S17 · el nombre de la campaña y el de cada conjunto se derivan del plan y
  // del contrato; el plan no los escribe.
  const nombres = derivarNombres({ plan, estandar, contrato, fecha });

  const campana = {
    nombre: nombres.campana,
    objective: OBJETIVO,
    status: campanaEstandar.estado_inicial,
    buying_type: campanaEstandar.compra,
    special_ad_categories: [...(campanaEstandar.categorias_especiales ?? [])],
    is_adset_budget_sharing_enabled: campanaEstandar.presupuesto_compartido_conjuntos,
  };
  if (plan.estructura === "CBO") {
    campana.daily_budget = aUnidadesMenores(plan.presupuesto_campana.importe);
    campana.bid_strategy = campanaEstandar.pujas;
  }

  const conjuntos = plan.conjuntos.map((conjunto, indice) => {
    const nombre = nombres.conjuntos[indice];
    const adset = {
      nombre,
      status: campanaEstandar.estado_inicial,
    };
    if (plan.estructura === "ABO") {
      adset.daily_budget = aUnidadesMenores(plan.presupuesto_conjunto.importe);
      adset.bid_strategy = campanaEstandar.pujas;
    }
    adset.destination_type = conjuntoEstandar.destination_type;
    adset.optimization_goal = conjuntoEstandar.optimization_goal;
    adset.billing_event = conjuntoEstandar.billing_event;
    adset.targeting = {
      publisher_platforms: plataformasDeApi(estandar),
      facebook_positions: [...conjuntoEstandar.facebook_positions],
      instagram_positions: [...conjuntoEstandar.instagram_positions],
      audience_network_positions: [...conjuntoEstandar.audience_network_positions],
      age_min: conjuntoEstandar.edad_minima,
      age_max: conjuntoEstandar.edad_maxima,
      genders: generosDeApi(estandar),
      geo_locations: geoDeApi(conjunto.geolocalizacion, contrato, sede),
            targeting_automation: { advantage_audience: conjuntoEstandar.ventaja_publico ? 1 : 0 },
    };
    // Los municipios que el dueño deja fuera se excluyen por nombre: un radio
    // no distingue términos, y sin esto entra quien vive al otro lado de la
    // linde aunque el área dibujada lo dejara fuera.
    const excluir = conjunto.geolocalizacion.excluir;
    const excluirRegiones = conjunto.geolocalizacion.excluir_regiones;
    const excluirPuntos = conjunto.geolocalizacion.excluir_puntos;
    if (Array.isArray(excluir) || Array.isArray(excluirRegiones) || Array.isArray(excluirPuntos)) {
      adset.targeting.excluded_geo_locations = {};
      if (Array.isArray(excluir) && excluir.length > 0) {
        adset.targeting.excluded_geo_locations.cities = ciudadesDeApi(excluir);
      }
      // Provincias enteras: es como se cierra el país alrededor de la sede.
      // Sin esto, un radio de 10 km deja entrar a quien está de paso.
      if (Array.isArray(excluirRegiones) && excluirRegiones.length > 0) {
        adset.targeting.excluded_geo_locations.regions = excluirRegiones.map((region) => ({
          key: aTexto(region.clave),
          name: region.nombre,
          country: region.pais,
        }));
      }
      // Pines excluidos: es como el dueño cierra las zonas donde ya no quiere
      // gastar. Van en la misma forma que los de inclusión, con su unidad.
      if (Array.isArray(excluirPuntos) && excluirPuntos.length > 0) {
        adset.targeting.excluded_geo_locations.custom_locations = puntosDeApi(excluirPuntos);
      }
    }
    // S2 · el evento va dentro de promoted_object, no como string suelto. El
    // píxel siempre sale del contrato (el estándar no lo escribe a mano).
    const evento = esObjeto(conjuntoEstandar.promoted_object)
      ? conjuntoEstandar.promoted_object
      : {};
    adset.promoted_object = {
      pixel_id: aTexto(contrato.meta.pixel),
      custom_event_type: evento.custom_event_type,
      ...(noVacio(evento.custom_event_str) ? { custom_event_str: evento.custom_event_str } : {}),
      smart_pse_enabled: evento.smart_pse_enabled === true,
    };
    // DSA · desde que Meta lo exige en la Unión Europea, el conjunto tiene que
    // declarar quién se promociona y quién paga. Sin esto la API responde 100
    // con el subcódigo 3858081 y no crea nada. Los dos nombres salen del
    // contrato de la clínica, nunca de una cadena escrita a mano acá.
    const anunciante = aTexto(contrato.nombre);
    if (noVacio(anunciante)) {
      adset.dsa_beneficiary = anunciante;
      adset.dsa_payor = anunciante;
    }
    // El interruptor es del anuncio (§2.1): se fuerza en cada uno al crearlo.
    const multianuncianteApagado = !conjuntoEstandar.anuncios_multianunciante;
    adset.anuncios = conjunto.anuncios.map((anuncio) => {
      return {
        nombre: nombreDeAnuncio(nombre, anuncio.angulo),
        angulo: anuncio.angulo,
        multi_advertiser_ads_opted_out: multianuncianteApagado,
        video: anuncio.video,
        // T4 · el vídeo: `video_id` cuando ya está en la biblioteca de la
        // cuenta; `video_archivo` cuando hay que subirlo al ejecutar (en seco
        // sólo se muestra, pendiente de subir).
        ...(anuncio.video_id !== undefined ? { video_id: aTexto(anuncio.video_id) } : {}),
        ...(anuncio.video_archivo !== undefined ? { video_archivo: anuncio.video_archivo } : {}),
        // La imagen viaja igual que el vídeo: `imagen_hash` si ya está en la
        // cuenta, `imagen_archivo` si hay que subirla al ejecutar.
        ...(anuncio.imagen_hash !== undefined ? { imagen_hash: aTexto(anuncio.imagen_hash) } : {}),
        ...(anuncio.imagen_archivo !== undefined ? { imagen_archivo: anuncio.imagen_archivo } : {}),
        // S16 · el texto viaja en el plan y termina en el creativo
        // (video_data.title y video_data.message).
        titulo: anuncio.titulo,
        texto_principal: anuncio.texto_principal,
        sede,
        status: campanaEstandar.estado_inicial,
        creative: {
          page_id: aTexto(contrato.meta.pagina),
          destination_type: anuncioEstandar.destino,
          call_to_action_type: anuncioEstandar.cta,
          link: enlaceDeLanding(contrato, landing),
          url_tags: anuncioEstandar.url_tags,
          // S5 · ambos explícitos en off: T4 no manda formulario ni complementos.
          instant_form: anuncioEstandar.formulario_instantaneo,
          browser_add_ons: [...anuncioEstandar.complementos_navegador],
        },
      };
    });
    return adset;
  });

  return {
    cuenta: aTexto(contrato.meta.cuenta),
    clinica: plan.clinica,
    sede,
    estructura: plan.estructura,
    campana,
    conjuntos,
  };
}
