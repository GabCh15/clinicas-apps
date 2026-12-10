/**
 * Cabeceras que dependen de la ruta.
 *
 * Cloudflare Pages aplica `public/_headers`, pero el VPS no: ahí sirve un Node con
 * el adaptador de Astro y las cabeceras de `_headers` se pierden. Este middleware
 * es el único sitio que funciona en los dos despliegues.
 *
 * Qué se marca y por qué:
 *
 * - `/moratalaz-financiacion` es el SEGUNDO paso de un formulario, no una landing.
 *   No se enlaza, no es destino de anuncio y el layout ya la marca `noindex`. Con
 *   esto, además, cualquier rastreador que mire cabeceras en vez de HTML recibe la
 *   orden de no indexar: la puerta que quedaba abierta era que llegara solo.
 *
 * Nada de esto cambia lo que ve una persona: la página es idéntica para todos.
 */
import { defineMiddleware } from "astro:middleware";
import { isSlugAllowed } from "./config/clinic";
import { clinicFromEnv } from "./lib/clinic-env";

const RUTAS_SIN_INDICE = new Set(["/moratalaz-financiacion", "/av-asturias-financiacion"]);

export const onRequest = defineMiddleware(async (context, next): Promise<Response> => {
  const ruta = context.url.pathname.replace(/\/+$/, "") || "/";
  const clinic = clinicFromEnv();
  if (clinic === "jane-doe" && ruta !== "/" && ruta !== "/privacidad" && !isSlugAllowed(clinic, ruta.slice(1))) {
    return new Response(null, { status: 404 });
  }

  const respuesta = await next();
  if (RUTAS_SIN_INDICE.has(ruta)) {
    respuesta.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
  }
  return respuesta;
});
