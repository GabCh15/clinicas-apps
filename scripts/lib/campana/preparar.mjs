/**
 * Modo `--preparar` (T10, S19): deja el plan en borrador con todo lo mecánico
 * resuelto y los textos vacíos a propósito.
 *
 * Pasos, en este orden:
 *   1. baja los enlaces a la carpeta de trabajo (los archivos locales se usan
 *      tal cual),
 *   2. transcribe cada vídeo con `scripts/transcribir.py` (la transcripción va
 *      junto al plan; si ya existe, no se repite),
 *   3. sube a la cuenta los vídeos que no tengan `video_id` y guarda el id que
 *      devuelve Meta,
 *   4. propone un ángulo por anuncio —un slug estable del nombre del vídeo—; los
 *      definitivos los decide el modelo,
 *   5. devuelve el plan borrador con sede, estructura, geografía, conjuntos y
 *      anuncios, con `titulo` y `texto_principal` vacíos.
 *
 * Nada de esto escribe el plan: lo escribe quien llama, una sola vez y al final,
 * para que un fallo no deje el plan a medias. La descarga, la transcripción y el
 * cliente de Meta se inyectan: acá no hay red ni subprocesos.
 *
 * En Meta no se crea nada más que la subida de vídeos: ni campaña, ni conjuntos,
 * ni anuncios.
 */

import { existsSync, mkdirSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { slugDePlan } from "./comprobante.mjs";
import { RAIZ } from "./documentos.mjs";
import { canalDelPlan } from "./nombre.mjs";
import { noVacio } from "./util.mjs";

/** Fallo de la preparación: dice en qué paso y qué quedó subido a la cuenta. */
export class ErrorPreparacion extends Error {
  constructor(mensaje, { paso, subidos = [], transcripciones = [] } = {}) {
    super(mensaje);
    this.name = "ErrorPreparacion";
    this.paso = paso;
    this.subidos = subidos;
    this.transcripciones = transcripciones;
  }
}

/** ¿Hay que subir algún vídeo? Sin esto no hace falta token ni cliente. */
export function necesitaSubida(plan) {
  const anuncios = Array.isArray(plan?.conjuntos)
    ? plan.conjuntos.flatMap((conjunto) => (Array.isArray(conjunto?.anuncios) ? conjunto.anuncios : []))
    : [];
  return anuncios.some((anuncio) => anuncio?.video_id === undefined);
}

/**
 * Ángulo propuesto (S19): slug estable del nombre del vídeo.
 * "GL_6" → "gl-6"; "implantes_moratalaz 01.mp4" → "implantes-moratalaz-01-mp4".
 */
/** Nombre visible del vídeo a partir de la ruta o el enlace, sin extensión. */
export function nombreDesdeFuente(fuente) {
  const limpio = String(fuente ?? "").split(/[?#]/)[0].split(/[\/]/).pop() ?? "";
  return limpio.replace(/\.[^.]+$/, "").trim();
}

export function slugDeVideo(nombre) {
  const slug = String(nombre ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug;
}

/** Ruta para el plan: relativa al repo cuando está dentro; absoluta cuando no. */
export function rutaParaElPlan(ruta) {
  const absoluta = resolve(ruta);
  const relativa = relative(RAIZ, absoluta);
  const dentro = relativa !== "" && !relativa.startsWith("..") && !isAbsolute(relativa);
  return (dentro ? relativa : absoluta).split(sep).join("/");
}

/** Nombre del archivo bajado: el del enlace, saneado y sin repetir. */
function nombreDeArchivo(url, indice, usados) {
  let base = "";
  try {
    base = basename(new URL(String(url)).pathname);
  } catch {
    base = "";
  }
  base = base.replace(/[\\/:*?"<>|]+/g, "-").trim();
  if (base === "" || base === "." || base === "..") base = `video-${indice + 1}.mp4`;
  let nombre = base;
  let n = 1;
  while (usados.has(nombre)) {
    n += 1;
    nombre = `${base.replace(/(\.[^.]+)?$/, "")}-${n}${base.match(/(\.[^.]+)$/)?.[0] ?? ""}`;
  }
  usados.add(nombre);
  return nombre;
}

/** La transcripción vive junto al plan, con el nombre del vídeo (convención del repo). */
function nombreDeTranscripcion(slug, video) {
  const seguro = String(video).replace(/[\\/:*?"<>|]+/g, "-");
  return `${slug}.${seguro}.transcripcion.txt`;
}

/**
 * @param {{
 *   plan: any, estandar: any, contrato: any, rutaPlan: string,
 *   carpetaTrabajo: string, carpetaTranscripciones: string,
 *   cliente?: any, descargar: (entrada: { url: string, destino: string }) => Promise<void>,
 *   transcribir: (entrada: { video: string, salida: string }) => Promise<void>,
 * }} entrada
 * @returns {Promise<{
 *   documento: any, rutaPlan: string,
 *   anuncios: Array<{ conjunto: number, anuncio: number, video: string, angulo: string, videoId: string | null, archivo: string | null, subido: boolean, transcripcion: string | null }>,
 *   subidos: Array<{ video: string, videoId: string }>,
 *   transcripciones: string[],
 *   faltanTextos: string[],
 * }>}
 */
export async function prepararPlan({
  plan,
  estandar,
  contrato,
  rutaPlan,
  carpetaTrabajo,
  carpetaTranscripciones,
  cliente = null,
  descargar,
  transcribir,
} = {}) {
  if (typeof descargar !== "function") {
    throw new Error("la preparación necesita una función de descarga");
  }
  if (typeof transcribir !== "function") {
    throw new Error("la preparación necesita una función de transcripción");
  }

  const slug = slugDePlan(rutaPlan);
  const anuncios = [];
  for (const [i, conjunto] of plan.conjuntos.entries()) {
    for (const [j, anuncio] of conjunto.anuncios.entries()) {
      anuncios.push({
        conjunto: i,
        anuncio: j,
        // Sin `video` en el plan, el nombre sale del archivo o del enlace: en
        // preparación pedirlo a mano es justo el trabajo que esto quita.
        video:
          (noVacio(anuncio.video)
            ? String(anuncio.video)
            : nombreDesdeFuente(anuncio.video_archivo ?? anuncio.video_url)) || null,
        angulo: noVacio(anuncio.angulo) ? anuncio.angulo : null,
        videoId: anuncio.video_id !== undefined ? String(anuncio.video_id) : null,
        archivo: null,
        rutaEnPlan: null,
        subido: false,
        transcripcion: null,
      });
    }
  }
  const de = (i, j) => anuncios.find((entrada) => entrada.conjunto === i && entrada.anuncio === j);
  const subidos = [];
  const transcripciones = [];

  // 1 · de dónde sale cada vídeo: el archivo local se usa tal cual y el enlace se
  // baja a la carpeta de trabajo. Todo antes de tocar la API.
  const usados = new Set();
  for (const entrada of anuncios) {
    const original = plan.conjuntos[entrada.conjunto].anuncios[entrada.anuncio];
    if (entrada.videoId !== null) continue;
    if (original.video_archivo !== undefined) {
      const absoluta = resolve(RAIZ, String(original.video_archivo));
      if (!existsSync(absoluta)) {
        throw new ErrorPreparacion(`no existe el vídeo ${original.video_archivo}`, {
          paso: "lectura",
          transcripciones,
        });
      }
      entrada.archivo = absoluta;
      entrada.rutaEnPlan = String(original.video_archivo);
      continue;
    }
    const url = String(original.video_url);
    const destino = join(carpetaTrabajo, nombreDeArchivo(url, entrada.conjunto + entrada.anuncio, usados));
    mkdirSync(carpetaTrabajo, { recursive: true });
    try {
      await descargar({ url, destino });
    } catch (error) {
      throw new ErrorPreparacion(`no se pudo bajar el vídeo ${url}: ${error?.message ?? error}`, {
        paso: "descarga",
        transcripciones,
      });
    }
    if (!existsSync(destino) || statSync(destino).size === 0) {
      throw new ErrorPreparacion(`la descarga de ${url} no dejó el archivo ${destino}`, {
        paso: "descarga",
        transcripciones,
      });
    }
    entrada.archivo = destino;
    entrada.rutaEnPlan = rutaParaElPlan(destino);
  }

  // 2 · transcripciones. Si la del plan ya está, no se repite.
  mkdirSync(carpetaTranscripciones, { recursive: true });
  for (const entrada of anuncios) {
    if (entrada.archivo === null) continue;
    const salida = join(carpetaTranscripciones, nombreDeTranscripcion(slug, entrada.video));
    entrada.transcripcion = salida;
    if (existsSync(salida) && statSync(salida).size > 0) {
      transcripciones.push(salida);
      continue;
    }
    try {
      await transcribir({ video: entrada.archivo, salida });
    } catch (error) {
      throw new ErrorPreparacion(
        `no se pudo transcribir «${entrada.video}»: ${error?.message ?? error}`,
        { paso: "transcripción", transcripciones },
      );
    }
    if (!existsSync(salida) || statSync(salida).size === 0) {
      throw new ErrorPreparacion(
        `el transcriptor no escribió la transcripción de «${entrada.video}» (${salida})`,
        { paso: "transcripción", transcripciones },
      );
    }
    transcripciones.push(salida);
  }

  // 3 · subidas: sólo los vídeos que todavía no tienen id.
  const pendientes = anuncios.filter((entrada) => entrada.videoId === null);
  if (pendientes.length > 0 && cliente === null) {
    throw new ErrorPreparacion(
      "hay vídeos sin video_id y no hay cliente de Meta: sin META_ACCESS_TOKEN no se pueden subir",
      { paso: "subida", transcripciones },
    );
  }
  for (const entrada of pendientes) {
    try {
      const id = await cliente.subirVideo({
        cuenta: String(contrato?.meta?.cuenta ?? ""),
        archivo: entrada.archivo,
        nombre: entrada.video,
      });
      entrada.videoId = String(id);
      entrada.subido = true;
      subidos.push({ video: entrada.video, videoId: entrada.videoId });
    } catch (error) {
      throw new ErrorPreparacion(
        `no se pudo subir el vídeo «${entrada.video}»: ${error?.message ?? error}`,
        { paso: "subida", subidos, transcripciones },
      );
    }
  }

  // 4 · ángulos: los que ya trae el plan se respetan; el resto sale del nombre
  // del vídeo, sin repetir.
  const usadosAngulo = new Set(anuncios.map((entrada) => entrada.angulo).filter((angulo) => angulo !== null));
  for (const entrada of anuncios) {
    if (entrada.angulo !== null) continue;
    const base = slugDeVideo(entrada.video) || "video";
    let propuesto = base;
    let n = 1;
    while (usadosAngulo.has(propuesto)) {
      n += 1;
      propuesto = `${base}-${n}`;
    }
    usadosAngulo.add(propuesto);
    entrada.angulo = propuesto;
  }

  // 5 · documento borrador. Un anuncio queda con `video_id` (ya está en la
  // cuenta) y nunca con las dos formas a la vez: `video_archivo` es sólo el
  // paso previo a la subida.
  const documento = {
    version: 1,
    clinica: plan.clinica,
    sede: plan.sede,
    canal: canalDelPlan(plan, estandar),
    estructura: plan.estructura,
    ...(plan.presupuesto_campana === undefined ? {} : { presupuesto_campana: plan.presupuesto_campana }),
    ...(plan.presupuesto_conjunto === undefined ? {} : { presupuesto_conjunto: plan.presupuesto_conjunto }),
    conjuntos: plan.conjuntos.map((conjunto, i) => ({
      geolocalizacion: conjunto.geolocalizacion,
      anuncios: conjunto.anuncios.map((original, j) => {
        const entrada = de(i, j);
        return {
          video: entrada.video,
          // La ruta local se conserva aunque el vídeo ya esté subido: sin ella
          // no habría de dónde transcribir en la siguiente pasada.
          ...(entrada.rutaEnPlan === null ? {} : { video_archivo: entrada.rutaEnPlan }),
          ...(entrada.videoId === null ? {} : { video_id: entrada.videoId }),
          angulo: entrada.angulo,
          titulo: noVacio(original.titulo) ? original.titulo : "",
          texto_principal: noVacio(original.texto_principal) ? original.texto_principal : "",
        };
      }),
    })),
  };

  // Lo que falta se dice explícitamente: el ejecutor no inventa textos.
  const faltanTextos = [];
  documento.conjuntos.forEach((conjunto, i) => {
    conjunto.anuncios.forEach((anuncio, j) => {
      if (!noVacio(anuncio.titulo)) faltanTextos.push(`conjuntos[${i}].anuncios[${j}].titulo`);
      if (!noVacio(anuncio.texto_principal)) {
        faltanTextos.push(`conjuntos[${i}].anuncios[${j}].texto_principal`);
      }
    });
  });

  return {
    documento,
    rutaPlan,
    anuncios,
    subidos,
    transcripciones,
    faltanTextos,
  };
}

/** Carpeta de trabajo por defecto, junto a los demás artefactos de campañas. */
export const RUTA_TRABAJO = join(RAIZ, "campaigns", "trabajo");

/** Carpeta de trabajo de un plan: campaigns/trabajo/<slug del plan>. */
export function carpetaDeTrabajo(rutaPlan) {
  return join(RUTA_TRABAJO, slugDePlan(rutaPlan));
}

/** La transcripción de un plan vive al lado del plan. */
export function carpetaDeTranscripciones(rutaPlan) {
  return dirname(resolve(RAIZ, rutaPlan));
}
