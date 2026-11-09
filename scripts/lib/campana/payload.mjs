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

/**
 * S2 · "Ubicación de la conversión: Sitio Web · Pixel · Evento user_lead".
 * El estándar no trae el objetivo explícito de la campaña: sitio web + píxel +
 * user_lead es el objetivo de clientes potenciales de Meta.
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

function geoDeApi(geo, contrato) {
  const unidad = GEO_API[geo.tipo];
  if (!unidad) throw new Error(`geolocalización "${geo.tipo}" sin traducción a la API`);
  const sede = esObjeto(contrato.sedes) ? contrato.sedes[geo.sede] : undefined;
  if (!esObjeto(sede) || !esObjeto(sede.coordenadas)) {
    throw new Error(`la sede "${geo.sede}" no tiene coordenadas en el contrato`);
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

/** El creativo apunta a la landing de la sede, sobre el dominio del contrato. */
function enlaceDeSede(contrato, sede) {
  const landing = esObjeto(contrato.sedes) ? contrato.sedes[sede]?.landing : undefined;
  if (!noVacio(landing) || !noVacio(contrato.meta?.dominio)) {
    throw new Error(`la sede "${sede}" no tiene landing/dominio en el contrato`);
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
 * @param {{ plan: any, estandar: any, contrato: any }} documentos
 *   Se espera un plan ya validado (validarPlan === []).
 */
export function construirPayload({ plan, estandar, contrato }) {
  const campanaEstandar = estandar.campana;
  const conjuntoEstandar = estandar.conjunto;
  const anuncioEstandar = estandar.anuncio;

  const campana = {
    nombre: plan.nombre,
    objective: OBJETIVO,
    status: campanaEstandar.estado_inicial,
    buying_type: campanaEstandar.compra,
    bid_strategy: campanaEstandar.pujas,
    special_ad_categories: [...(campanaEstandar.categorias_especiales ?? [])],
  };
  if (plan.estructura === "CBO") {
    campana.daily_budget = aUnidadesMenores(plan.presupuesto_campana.importe);
  }

  const conjuntos = plan.conjuntos.map((conjunto) => {
    const adset = {
      nombre: conjunto.nombre,
      status: campanaEstandar.estado_inicial,
    };
    if (plan.estructura === "ABO") {
      adset.daily_budget = aUnidadesMenores(plan.presupuesto_conjunto.importe);
    }
    adset.destination_type = conjuntoEstandar.ubicacion_conversion;
    adset.targeting = {
      publisher_platforms: plataformasDeApi(estandar),
      facebook_positions: [...conjuntoEstandar.facebook_positions],
      instagram_positions: [...conjuntoEstandar.instagram_positions],
      audience_network_positions: [...conjuntoEstandar.audience_network_positions],
      age_min: conjuntoEstandar.edad_minima,
      age_max: conjuntoEstandar.edad_maxima,
      genders: generosDeApi(estandar),
      geo_locations: geoDeApi(conjunto.geolocalizacion, contrato),
    };
    adset.promoted_object = {
      pixel_id: aTexto(contrato.meta.pixel),
      custom_event_type: conjuntoEstandar.evento,
    };
    adset.multi_advertiser_ads_opted_out = !conjuntoEstandar.anuncios_multianunciante;
    adset.anuncios = conjunto.anuncios.map((anuncio) => {
      const sede = anuncio.sede ?? conjunto.geolocalizacion.sede;
      return {
        nombre: `${conjunto.nombre} · ${anuncio.angulo}`,
        angulo: anuncio.angulo,
        video: anuncio.video,
        sede,
        status: campanaEstandar.estado_inicial,
        creative: {
          page_id: aTexto(contrato.meta.pagina),
          destination_type: anuncioEstandar.destino,
          call_to_action_type: anuncioEstandar.cta,
          link: enlaceDeSede(contrato, sede),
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
    estructura: plan.estructura,
    campana,
    conjuntos,
  };
}
