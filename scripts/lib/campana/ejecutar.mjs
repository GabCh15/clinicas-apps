/**
 * Ejecución real del plan contra la API de Meta (T4, S12).
 *
 * Todo o nada: primero sube los vídeos que falten (los que el plan declara por
 * archivo), después crea la campaña, después todos los conjuntos, después todos
 * los creativos y por último todos los anuncios. Si un paso falla, deshace lo
 * creado en el orden inverso exacto (anuncios → creativos → conjuntos → campaña
 * → vídeos subidos) y devuelve el parte con lo creado, lo borrado y lo que
 * quedó huérfano.
 *
 * No hay híbrido (S12): nunca se deja media campaña viva, ni siquiera pausada.
 *
 * `cliente` es el de meta.mjs; acá no se toca la red ni el disco. El único
 * acceso al disco es el que el cliente hace para leer el archivo del vídeo.
 */

/** Tipos de objeto creado: el orden de la lista es el orden de creación. */
const TIPOS = {
  VIDEO: "vídeo",
  IMAGEN: "imagen",
  CAMPANA: "campaña",
  CONJUNTO: "conjunto",
  CREATIVO: "creativo",
  ANUNCIO: "anuncio",
};

/**
 * @param {{
 *   payload: any,
 *   cliente: any,
 *   resolverArchivo?: (ruta: string) => string,
 * }} entrada
 *   `resolverArchivo` convierte la ruta del plan (relativa al repo) en la ruta
 *   desde la que se lee el archivo; por defecto se usa tal cual.
 * @returns {Promise<{
 *   ok: boolean,
 *   error: Error | null,
 *   ids: {
 *     campana: string | null,
 *     conjuntos: Array<{ id: string | null, videos: Array<string | null>, creativos: Array<string | null>, anuncios: Array<string | null> }>
 *   },
 *   creado: Array<{ tipo: string, id: string, etiqueta: string }>,
 *   borrado: Array<{ tipo: string, id: string, etiqueta: string }>,
 *   fallos: Array<{ tipo: string, id: string, etiqueta: string, mensaje: string }>
 * }>}
 */
export async function ejecutarPlan({ payload, cliente, resolverArchivo = (ruta) => ruta }) {
  // Lo creado, en orden de creación: el rollback lo recorre al revés.
  const creado = [];
  // Los ids con la forma del comprobante (campaña y, por conjunto, sus hijos).
  const ids = {
    campana: null,
    conjuntos: payload.conjuntos.map((conjunto) => ({
      id: null,
      videos: conjunto.anuncios.map(() => null),
      creativos: conjunto.anuncios.map(() => null),
      anuncios: conjunto.anuncios.map(() => null),
    })),
  };

  async function crear(tipo, etiqueta, crearObjeto) {
    const id = await crearObjeto();
    creado.push({ tipo, id, etiqueta });
    return id;
  }

  try {
    // La pieza de cada anuncio va primero: si no se puede subir, no se crea ni
    // la campaña. Un anuncio lleva vídeo o imagen, nunca los dos (validador).
    for (const [i, conjunto] of payload.conjuntos.entries()) {
      for (const [j, anuncio] of conjunto.anuncios.entries()) {
        if (anuncio.imagen_hash !== undefined) {
          // La imagen ya está en la biblioteca de la cuenta: se usa su hash.
          ids.conjuntos[i].videos[j] = String(anuncio.imagen_hash);
          continue;
        }
        if (anuncio.imagen_archivo !== undefined) {
          ids.conjuntos[i].videos[j] = await crear(TIPOS.IMAGEN, anuncio.imagen_archivo, () =>
            cliente.subirImagen({
              cuenta: payload.cuenta,
              archivo: resolverArchivo(anuncio.imagen_archivo),
              nombre: anuncio.imagen_archivo,
            }),
          );
          continue;
        }
        if (anuncio.video_id !== undefined) {
          // Ya está en la biblioteca de la cuenta: se usa tal cual.
          ids.conjuntos[i].videos[j] = String(anuncio.video_id);
          continue;
        }
        if (anuncio.video_archivo === undefined) {
          throw new Error(
            `el anuncio «${anuncio.nombre}» no tiene video_id ni video_archivo: no hay vídeo que usar`,
          );
        }
        ids.conjuntos[i].videos[j] = await crear(TIPOS.VIDEO, anuncio.video_archivo, () =>
          cliente.subirVideo({
            cuenta: payload.cuenta,
            archivo: resolverArchivo(anuncio.video_archivo),
            nombre: anuncio.video,
          }),
        );
      }
    }

    ids.campana = await crear(TIPOS.CAMPANA, payload.campana.nombre, () =>
      cliente.crearCampana({ cuenta: payload.cuenta, campana: payload.campana }),
    );

    for (const [i, conjunto] of payload.conjuntos.entries()) {
      ids.conjuntos[i].id = await crear(TIPOS.CONJUNTO, conjunto.nombre, () =>
        cliente.crearConjunto({ cuenta: payload.cuenta, campanaId: ids.campana, conjunto }),
      );
    }

    for (const [i, conjunto] of payload.conjuntos.entries()) {
      for (const [j, anuncio] of conjunto.anuncios.entries()) {
        ids.conjuntos[i].creativos[j] = await crear(TIPOS.CREATIVO, anuncio.nombre, async () => {
          const pieza = ids.conjuntos[i].videos[j];
          // La imagen no tiene miniatura que pedirle a Meta: el creativo de
          // imagen lleva su hash en `link_data`.
          if (anuncio.imagen_hash !== undefined || anuncio.imagen_archivo !== undefined) {
            return cliente.crearCreativo({
              cuenta: payload.cuenta,
              anuncio: { ...anuncio, imagen_hash: pieza },
            });
          }
          const imageUrl = await cliente.miniaturaDeVideo(pieza);
          return cliente.crearCreativo({
            cuenta: payload.cuenta,
            anuncio: { ...anuncio, video_id: pieza, image_url: imageUrl },
          });
        });
      }
    }

    for (const [i, conjunto] of payload.conjuntos.entries()) {
      for (const [j, anuncio] of conjunto.anuncios.entries()) {
        ids.conjuntos[i].anuncios[j] = await crear(TIPOS.ANUNCIO, anuncio.nombre, () =>
          cliente.crearAnuncio({
            cuenta: payload.cuenta,
            conjuntoId: ids.conjuntos[i].id,
            anuncio,
            creativoId: ids.conjuntos[i].creativos[j],
          }),
        );
      }
    }

    return { ok: true, error: null, ids, creado, borrado: [], fallos: [] };
  } catch (error) {
    const { borrado, fallos } = await deshacer({ cliente, creado });
    return { ok: false, error, ids, creado, borrado, fallos };
  }
}

/**
 * Rollback (S12): borra en orden inverso al de creación, incluidos los vídeos
 * que se subieron. Un fallo al borrar no corta el resto —hay que intentar
 * deshacer todo lo posible— y se devuelve para que el comando lo reporte como
 * error grave con los ids huérfanos.
 */
async function deshacer({ cliente, creado }) {
  const borrado = [];
  const fallos = [];
  for (const registro of [...creado].reverse()) {
    try {
      await cliente.borrar({ id: registro.id });
      borrado.push(registro);
    } catch (error) {
      fallos.push({ ...registro, mensaje: error?.message ?? String(error) });
    }
  }
  return { borrado, fallos };
}
