import { loadEnv } from "vite";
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

/**
 * Guard del build compartido (spec S3/L6).
 *
 * El artefacto que sirve a las nueve clínicas se compila SIN `CLINIC`: si el
 * entorno del build (o un `.env*`) la trae, el valor queda horneado en el
 * bundle. La precedencia de runtime de `src/lib/clinic-env.ts` ya hace que el
 * `process.env` del servicio gane, pero el requisito operativo (L6) sigue
 * siendo compilar con el entorno limpio. Este guard lo hace visible.
 *
 * - Sin `SHARED_BUILD`: el build por clínica sigue funcionando; si hay
 *   `CLINIC`, se avisa por consola con el valor encontrado.
 * - Con `SHARED_BUILD=1`: un `CLINIC` presente rompe el build en vez de avisar.
 */
export const SHARED_BUILD_FLAG = "SHARED_BUILD";

/** Texto del aviso de build contaminado, o `null` si no hay `CLINIC`. */
export function sharedBuildClinicWarning(rawClinic) {
  const value = typeof rawClinic === "string" ? rawClinic.trim() : "";
  if (value === "") return null;
  return (
    `CLINIC="${value}" está presente en el entorno del build. ` +
    "El artefacto compartido se compila SIN CLINIC y cada servicio la pone en su " +
    "EnvironmentFile; un build por clínica sigue siendo válido, pero su HTML no " +
    "sirve para las demás. Revisá también los .env* del proyecto."
  );
}

/**
 * `CLINIC` que traerían los `.env*` del proyecto para un build de producción.
 * `loadEnv` es la misma API con la que Vite inyecta `import.meta.env`, así que
 * si aparece aquí es que acabaría horneada en el bundle.
 */
function clinicFromDotEnvFiles(root) {
  try {
    return loadEnv("production", root, "").CLINIC ?? "";
  } catch {
    return "";
  }
}

/**
 * Avisa (o falla, con `SHARED_BUILD=1`) cuando el build lleva `CLINIC`.
 * Corre sólo en `command === "build"`: en `dev` un `.env` con CLINIC es lo
 * normal y no contamina ningún artefacto.
 */
function clinicEnvGuard() {
  return {
    name: "clinic-env-guard",
    hooks: {
      "astro:config:setup": ({ command, config }) => {
        if (command !== "build") return;
        const fromProcess = process.env.CLINIC ?? "";
        const fromDotEnv = fromProcess.trim() === "" ? clinicFromDotEnvFiles(config.root) : "";
        const warning = sharedBuildClinicWarning(fromProcess || fromDotEnv);
        if (!warning) return;
        if ((process.env[SHARED_BUILD_FLAG] ?? "") === "1") {
          throw new Error(`[clinic-env-guard] ${warning} (SHARED_BUILD=1)`);
        }
        console.warn(`[clinic-env-guard] ${warning}`);
      },
    },
  };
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
  integrations: [tailwind(), clinicEnvGuard()],
});
