import { defineConfig } from "astro/config";
import cloudflare from "@astrojs/cloudflare";
import netlify from "@astrojs/netlify";
import node from "@astrojs/node";
import tailwind from "@astrojs/tailwind";

/*
 * Destino del build. Cloudflare Pages sigue siendo el valor por defecto y su
 * salida no cambia: sólo `DEPLOY_TARGET` cambia de adaptador.
 *
 *   (sin definir) | "cloudflare" | cualquier otro valor -> @astrojs/cloudflare
 *   DEPLOY_TARGET=netlify                               -> @astrojs/netlify
 *   DEPLOY_TARGET=node                                  -> @astrojs/node standalone
 *
 * El destino `node` es para el servidor propio (VPS): genera
 * `dist/server/entry.mjs`, que se arranca con `node ./dist/server/entry.mjs`.
 */
export const DEFAULT_DEPLOY_TARGET = "cloudflare";
export const DEPLOY_TARGETS = ["cloudflare", "netlify", "node"];

/** Puerto por defecto del servidor Node cuando no hay `PORT`. */
export const DEFAULT_NODE_PORT = 4321;

/** Normaliza `DEPLOY_TARGET`: lo desconocido cae a Cloudflare (comportamiento histórico). */
export function deployTarget(raw) {
  return raw === "netlify" || raw === "node" ? raw : DEFAULT_DEPLOY_TARGET;
}

/**
 * Puerto del servidor Node, en este orden:
 *   1. `PORT` en el entorno del build -> default compilado en `dist/server/`.
 *   2. `DEFAULT_NODE_PORT` (4321).
 *
 * En runtime el servidor standalone vuelve a mirar `process.env.PORT` (y
 * `HOST`) ANTES que este valor compilado, así que ocho procesos del mismo
 * build conviven en puertos distintos con sólo `PORT=3001…3008` en su
 * `EnvironmentFile`. Un valor inválido rompe el build en vez de caer en
 * silencio a 4321 (dos procesos acabarían peleándose por el mismo puerto).
 */
export function resolveNodePort(raw) {
  const value = raw === undefined || raw === null ? "" : String(raw).trim();
  if (value === "") return DEFAULT_NODE_PORT;
  if (!/^\d+$/.test(value) || Number(value) > 65535) {
    throw new Error(`PORT inválido para DEPLOY_TARGET=node: "${value}" (esperado 1-65535)`);
  }
  return Number(value);
}

const target = deployTarget(process.env.DEPLOY_TARGET);

const ADAPTERS = {
  cloudflare: () => cloudflare(),
  netlify: () => netlify(),
  node: () => node({ mode: "standalone" }),
};

export default defineConfig({
  output: "hybrid",
  adapter: ADAPTERS[target](),
  // Sólo el destino Node necesita puerto propio; en Cloudflare/Netlify la
  // plataforma decide y `server` no se toca.
  ...(target === "node" ? { server: { port: resolveNodePort(process.env.PORT) } } : {}),
  integrations: [tailwind()],
});
