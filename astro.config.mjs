import { defineConfig } from "astro/config";
import cloudflare from "@astrojs/cloudflare";
import netlify from "@astrojs/netlify";
import tailwind from "@astrojs/tailwind";

// Cloudflare Pages sigue siendo el destino por defecto. Solo se cambia de
// adaptador cuando DEPLOY_TARGET=netlify (prueba de migración de una clínica).
const isNetlify = process.env.DEPLOY_TARGET === "netlify";

export default defineConfig({
  output: "hybrid",
  adapter: isNetlify ? netlify() : cloudflare(),
  integrations: [tailwind()],
});
