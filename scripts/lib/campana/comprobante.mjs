/**
 * Comprobante de una ejecución real: campañas/creados/<slug>-<AAAAMMDD-HHMM>.yaml
 *
 * Deja por escrito qué se creó —los ids que devolvió Meta— para poder auditar o
 * limpiar a mano más adelante. Nunca incluye el token ni ningún secreto.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { stringify as stringifyYaml } from "yaml";
import { RAIZ } from "./documentos.mjs";

/** Carpeta por defecto de los comprobantes (CAMPANA_COMPROBANTES la cambia). */
export const RUTA_CREADOS = join(RAIZ, "campaigns", "creados");

const dosDigitos = (numero) => String(numero).padStart(2, "0");

/** AAAAMMDD-HHMM en hora local: cuándo se creó, no en qué huso. */
export function marcaDeFecha(fecha = new Date()) {
  return (
    `${fecha.getFullYear()}${dosDigitos(fecha.getMonth() + 1)}${dosDigitos(fecha.getDate())}` +
    `-${dosDigitos(fecha.getHours())}${dosDigitos(fecha.getMinutes())}`
  );
}

/** El slug es el nombre del plan sin extensión: goi-alineadores.yaml -> goi-alineadores. */
export function slugDePlan(rutaPlan) {
  return basename(rutaPlan).replace(/\.ya?ml$/i, "");
}

/**
 * @param {{ carpeta?: string, plan: string, payload: any, ids: any, fecha?: Date }} entrada
 * @returns {{ ruta: string, nombre: string, documento: any }}
 */
export function escribirComprobante({ carpeta = RUTA_CREADOS, plan, payload, ids, fecha = new Date() }) {
  const nombre = `${slugDePlan(plan)}-${marcaDeFecha(fecha)}.yaml`;
  const ruta = join(carpeta, nombre);

  const documento = {
    version: 1,
    fecha: fecha.toISOString(),
    plan,
    cuenta: payload.cuenta,
    clinica: payload.clinica,
    campana: { nombre: payload.campana.nombre, id: ids.campana },
    conjuntos: payload.conjuntos.map((conjunto, i) => ({
      nombre: conjunto.nombre,
      id: ids.conjuntos[i]?.id ?? null,
      anuncios: conjunto.anuncios.map((anuncio, j) => ({
        nombre: anuncio.nombre,
        angulo: anuncio.angulo,
        video: anuncio.video,
        // El id real del vídeo: el del plan si ya estaba subido, el que devolvió
        // la subida si hubo que subirlo. Sin él, el creativo no se puede auditar.
        video_id: ids.conjuntos[i]?.videos[j] ?? null,
        ...(anuncio.video_archivo === undefined ? {} : { video_archivo: anuncio.video_archivo }),
        creativo: ids.conjuntos[i]?.creativos[j] ?? null,
        anuncio: ids.conjuntos[i]?.anuncios[j] ?? null,
      })),
    })),
  };

  mkdirSync(carpeta, { recursive: true });
  writeFileSync(ruta, stringifyYaml(documento), "utf8");
  return { ruta, nombre, documento };
}
