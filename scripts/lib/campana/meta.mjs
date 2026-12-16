/**
 * Cliente de la API de Meta (Graph). Es la única pieza del ejecutor que habla
 * con la red (T4).
 *
 * No decide nada (S14): traduce el payload en seco a los parámetros de la API y
 * devuelve los ids que Meta genera. El token viaja en la cabecera
 * `Authorization: Bearer`, nunca en la URL, en un mensaje de error ni en el
 * comprobante.
 *
 * `buscar` es inyectable para poder probar la ejecución sin red; por defecto es
 * el `fetch` del runtime.
 */

import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { noVacio } from "./util.mjs";

export const VERSION_POR_DEFECTO = "v21.0";
export const URL_POR_DEFECTO = "https://graph.facebook.com";

/** Error de la API de Meta, con los códigos que devuelve para diagnosticar. */
export class ErrorMeta extends Error {
  constructor(mensaje, { estado, codigo, subcodigo } = {}) {
    super(mensaje);
    this.name = "ErrorMeta";
    this.estado = estado;
    this.codigo = codigo;
    this.subcodigo = subcodigo;
  }
}

const texto = (valor) => String(valor);

/**
 * @param {{ token: string, url?: string, version?: string, buscar?: typeof fetch }} opciones
 */
export function clienteMeta({
  token,
  url = URL_POR_DEFECTO,
  version = VERSION_POR_DEFECTO,
  buscar = globalThis.fetch,
} = {}) {
  if (typeof token !== "string" || token.trim() === "") {
    throw new Error("falta el token de Meta: no se puede llamar a la API sin META_ACCESS_TOKEN");
  }
  if (typeof buscar !== "function") {
    throw new Error("falta la función de red: el cliente de Meta necesita un fetch");
  }

  // El token no se imprime nunca: si la API lo repitiera en un mensaje, se tapa.
  const redactar = (mensaje) => texto(mensaje).split(token).join("«token»");

  async function llamar(metodo, ruta, parametros = {}, cuerpoPeticion) {
    const destino = new URL(
      `${texto(url).replace(/\/+$/, "")}/${version}/${texto(ruta).replace(/^\/+/, "")}`,
    );
    for (const [clave, valor] of Object.entries(parametros)) {
      if (valor === undefined || valor === null) continue;
      destino.searchParams.set(clave, texto(valor));
    }

    let respuesta;
    try {
      respuesta = await buscar(destino, {
        method: metodo,
        headers: { authorization: `Bearer ${token}`, accept: "application/json" },
        ...(cuerpoPeticion === undefined ? {} : { body: cuerpoPeticion }),
      });
    } catch (error) {
      throw new ErrorMeta(`no se pudo hablar con la API de Meta: ${redactar(error?.message ?? error)}`);
    }

    let cuerpo = null;
    try {
      cuerpo = await respuesta.json();
    } catch {
      cuerpo = null;
    }

    const errorApi = cuerpo !== null && typeof cuerpo === "object" ? cuerpo.error : null;
    if (!respuesta.ok || errorApi) {
      const detalle =
        errorApi && noVacio(errorApi.message)
          ? errorApi.message
          : `la API respondió ${respuesta.status} sin detalle`;
      // Meta explica en error_user_msg qué campo rechaza: sin eso, un valor del
      // estándar que Meta no acepta se reporta como "Invalid parameter" y nada más.
      const explicacion =
        errorApi && noVacio(errorApi.error_user_msg)
          ? ` · ${errorApi.error_user_title ? `${errorApi.error_user_title}: ` : ""}${errorApi.error_user_msg}`
          : "";
      const codigos = [
        errorApi?.code !== undefined ? `code ${errorApi.code}` : null,
        errorApi?.error_subcode !== undefined ? `subcode ${errorApi.error_subcode}` : null,
      ].filter(Boolean);
      const mensaje = `${detalle}${codigos.length > 0 ? ` (${codigos.join(", ")})` : ""}${explicacion}`;
      throw new ErrorMeta(redactar(mensaje), {
        estado: respuesta.status,
        codigo: errorApi?.code,
        subcodigo: errorApi?.error_subcode,
      });
    }

    return cuerpo ?? {};
  }

  /** Sin id no hay objeto creado: se trata como paso fallido, no se inventa. */
  function idDe(cuerpo, que) {
    if (!noVacio(cuerpo?.id)) {
      throw new ErrorMeta(`la API no devolvió id para ${que}`);
    }
    return texto(cuerpo.id);
  }

  return {
    /**
     * POST /act_<cuenta>/advideos · sube el archivo del plan a la biblioteca de
     * vídeos de la cuenta y devuelve el id real que usa el creativo.
     *
     * Es una subida multipart en una sola petición: es la forma correcta para
     * los tamaños con los que se trabaja acá, sin dejar subidas a medias.
     */
    async subirVideo({ cuenta, archivo, nombre }) {
      let contenido;
      try {
        contenido = await readFile(archivo);
      } catch (error) {
        throw new ErrorMeta(`no se pudo leer el vídeo ${archivo}: ${redactar(error?.message ?? error)}`);
      }
      const formulario = new FormData();
      formulario.append("source", new Blob([contenido], { type: "video/mp4" }), basename(archivo));
      if (noVacio(nombre)) formulario.append("name", texto(nombre));
      const cuerpo = await llamar("POST", `${cuenta}/advideos`, {}, formulario);
      return idDe(cuerpo, "el vídeo");
    },

    /**
     * POST /act_<cuenta>/adimages · sube una imagen a la biblioteca de la
     * cuenta y devuelve su hash, que es lo que come el creativo de imagen.
     * El hash no es un id: Meta devuelve `{ images: { <nombre>: { hash } } }`.
     */
    async subirImagen({ cuenta, archivo, nombre }) {
      let contenido;
      try {
        contenido = await readFile(archivo);
      } catch (error) {
        throw new ErrorMeta(`no se pudo leer la imagen ${archivo}: ${redactar(error?.message ?? error)}`);
      }
      const extension = basename(archivo).toLowerCase().split(".").pop();
      const tipo = extension === "png" ? "image/png" : extension === "webp" ? "image/webp" : "image/jpeg";
      const formulario = new FormData();
      formulario.append("filename", new Blob([contenido], { type: tipo }), basename(archivo));
      const cuerpo = await llamar("POST", `${cuenta}/adimages`, {}, formulario);
      const hash = Object.values(cuerpo?.images ?? {})[0]?.hash;
      if (!noVacio(hash)) {
        throw new ErrorMeta(`la API no devolvió hash para la imagen ${nombre ?? archivo}`);
      }
      return texto(hash);
    },

    /** POST /act_<cuenta>/campaigns */
    async crearCampana({ cuenta, campana }) {
      const cuerpo = await llamar("POST", `${cuenta}/campaigns`, {
        name: campana.nombre,
        objective: campana.objective,
        status: campana.status,
        buying_type: campana.buying_type,
        bid_strategy: campana.bid_strategy,
        special_ad_categories: JSON.stringify(campana.special_ad_categories ?? []),
        // S1 · sólo CBO lo lleva en la campaña; ABO lo pone en cada conjunto.
        daily_budget: campana.daily_budget,
        is_adset_budget_sharing_enabled: campana.is_adset_budget_sharing_enabled,
      });
      return idDe(cuerpo, "la campaña");
    },

    /** POST /act_<cuenta>/adsets */
    async crearConjunto({ cuenta, campanaId, conjunto }) {
      const cuerpo = await llamar("POST", `${cuenta}/adsets`, {
        name: conjunto.nombre,
        campaign_id: campanaId,
        status: conjunto.status,
        daily_budget: conjunto.daily_budget,
        destination_type: conjunto.destination_type,
        optimization_goal: conjunto.optimization_goal,
        billing_event: conjunto.billing_event,
        // La puja vive en el objeto que tiene el presupuesto: aquí en ABO.
        bid_strategy: conjunto.bid_strategy,
        // S2/S3/S4/S9 · el targeting va tal cual el payload en seco (S14).
        targeting: JSON.stringify(conjunto.targeting),
        promoted_object: JSON.stringify(conjunto.promoted_object),
        // DSA · sin estos dos, Meta rechaza el conjunto en la Unión Europea
        // (código 100, subcódigo 3858081). Van sólo si el payload los trae.
        ...(conjunto.dsa_beneficiary ? { dsa_beneficiary: conjunto.dsa_beneficiary } : {}),
        ...(conjunto.dsa_payor ? { dsa_payor: conjunto.dsa_payor } : {}),
        // S10 · la geografía viaja dentro de targeting: no se reescribe acá.
      });
      return idDe(cuerpo, "el conjunto");
    },

    /**
     * POST /act_<cuenta>/adcreatives
     *
     * El creativo de un anuncio de vídeo: la página del contrato y el
     * `video_id` real del plan. `destination_type` y `browser_add_ons` del
     * payload describen el destino del anuncio (S5), no campos del creativo:
     * "sin formulario" es simplemente no mandar formulario.
     */
    /** Miniatura del vídeo: Meta la exige en video_data (subcode 1443226). */
    async miniaturaDeVideo(videoId) {
      const cuerpo = await llamar("GET", texto(videoId), { fields: "picture" });
      return cuerpo && cuerpo.picture ? String(cuerpo.picture) : null;
    },

    async crearCreativo({ cuenta, anuncio }) {
      const { creative } = anuncio;
      const esImagen = noVacio(anuncio.imagen_hash);
      if (!esImagen && !noVacio(anuncio.video_id)) {
        throw new ErrorMeta(
          `el anuncio «${anuncio.nombre}» no tiene video_id ni imagen_hash: con el nombre del vídeo ("${anuncio.video}") Meta no puede crear el creativo`,
        );
      }
      // S16 · sin título ni texto principal el anuncio se crea mudo: es error,
      // no un aviso (el validador ya lo exige; acá no se manda nada a medias).
      if (!noVacio(anuncio.titulo) || !noVacio(anuncio.texto_principal)) {
        throw new ErrorMeta(
          `el anuncio «${anuncio.nombre}» no tiene título o texto principal: el creativo saldría mudo (S16)`,
        );
      }
      // La pieza manda la forma del objeto: un vídeo va en `video_data` y una
      // imagen en `link_data` (con su `image_hash` y el mismo enlace y CTA).
      const pieza = esImagen
        ? {
            link_data: {
              image_hash: texto(anuncio.imagen_hash),
              link: creative.link,
              name: texto(anuncio.titulo),
              message: texto(anuncio.texto_principal),
              call_to_action: {
                type: creative.call_to_action_type,
                value: { link: creative.link },
              },
            },
          }
        : {
            video_data: {
              video_id: texto(anuncio.video_id),
              // La miniatura la sirve el propio vídeo ya subido.
              ...(noVacio(anuncio.image_url) ? { image_url: texto(anuncio.image_url) } : {}),
              // S7/S8 · título y texto principal escritos por el modelo, tal
              // cual vienen del plan.
              title: texto(anuncio.titulo),
              message: texto(anuncio.texto_principal),
              call_to_action: {
                type: creative.call_to_action_type,
                value: { link: creative.link },
              },
            },
          };
      const cuerpo = await llamar("POST", `${cuenta}/adcreatives`, {
        name: anuncio.nombre,
        object_story_spec: JSON.stringify({ page_id: creative.page_id, ...pieza }),
        // S6 · los parámetros de URL exactos del estándar, en el creativo.
        url_tags: creative.url_tags,
      });
      const creativoId = idDe(cuerpo, "el creativo");
      // Related media: Meta puede pegar medios de la biblioteca de la cuenta al
      // anuncio y rotarlos en lugar del creativo. No se puede apagar por API
      // (media_sourcing_spec no admite create ni update), pero sí se puede leer:
      // si trae algo, el creativo está contaminado y no se publica.
      const lectura = await llamar("GET", texto(creativoId), { fields: "media_sourcing_spec" });
      const relacionados = lectura && lectura.media_sourcing_spec && lectura.media_sourcing_spec.related_media;
      const pegados = (relacionados?.images?.length ?? 0) + (relacionados?.videos?.length ?? 0);
      if (pegados > 0) {
        throw new ErrorMeta(
          `el creativo «${anuncio.nombre}» lleva ${pegados} medio(s) relacionado(s) de la biblioteca: Meta rotaría otros anuncios dentro del nuestro. Apágalo en Ads Manager (Medios → multimedia relacionada, 0 seleccionados) y vuelve a intentarlo`,
        );
      }
      return creativoId;
    },

    /** POST /act_<cuenta>/ads */
    async crearAnuncio({ cuenta, conjuntoId, anuncio, creativoId }) {
      const cuerpo = await llamar("POST", `${cuenta}/ads`, {
        name: anuncio.nombre,
        adset_id: conjuntoId,
        status: anuncio.status,
        creative: JSON.stringify({ creative_id: creativoId }),
        // El interruptor de anuncios multianunciante vive en el ANUNCIO, no en
        // el conjunto: mandarlo en el conjunto devuelve éxito y Meta lo ignora,
        // así que el anuncio salía con el valor por defecto (encendido).
        multi_advertiser_ads_opted_out: anuncio.multi_advertiser_ads_opted_out,
      });
      return idDe(cuerpo, "el anuncio");
    },

    /** DELETE /<id> · para el rollback (S12). */
    async borrar({ id }) {
      await llamar("DELETE", `${id}`);
      return texto(id);
    },

    /** GET /<id> · lectura puntual, para comprobar el resultado. */
    leer({ id, campos }) {
      return llamar("GET", `${id}`, { fields: campos ? campos.join(",") : undefined });
    },
  };
}
