import type { APIRoute } from "astro";
import { handleWhatsAppClick } from "../../../functions/api/whatsapp-click";
import { serverEnv } from "./lead";

export const prerender = false;

/**
 * S22 · destino Node (VPS con @astrojs/node). La lógica NO vive aquí: delega en
 * el handler compartido `functions/api/whatsapp-click.ts`, igual que
 * `src/pages/api/lead.ts` delega en `handleLeadRequest`. En Cloudflare Pages el
 * handler responde por la misma ruta a través del adapter, así que los dos
 * destinos comparten una sola implementación.
 *
 * El entorno de servidor sale de `serverEnv` (precedencia única del repo:
 * import.meta.env → process.env → locals.runtime.env).
 */
export const POST: APIRoute = async ({ request, locals }) => {
  const result = await handleWhatsAppClick(
    request,
    serverEnv(locals, import.meta.env as Record<string, unknown>),
  );
  return Response.json(result.json, { status: result.status });
};
