import type { APIRoute } from "astro";
import { handleLeadRequest } from "../../../functions/api/lead";
import { adapterFor } from "../../../functions/api/adapters/registry";

export const prerender = false;

/**
 * The adapter map lives in ONE place: `functions/api/adapters/registry.ts`.
 * This route only re-exports the resolver so the HTTP path and the Cloudflare
 * Functions path can never disagree about which adapter a clinic uses.
 */
export { adapterFor };

/**
 * Origen de las variables de servidor, de MENOR a MAYOR prioridad (el último
 * gana). Copiado literal en `serverEnv`, que es la única implementación:
 *
 *   1. `import.meta.env`   variables del build y del `.env` de desarrollo.
 *   2. `process.env`       entorno del proceso en runtime.
 *   3. `locals.runtime.env` entorno del borde (Cloudflare Pages).
 *
 * Por qué este orden:
 * - En Cloudflare Pages (`workerd`) no existe `process.env`: la capa 3 es la
 *   que trae los secretos reales y por eso va arriba.
 * - En un VPS con `@astrojs/node` no existe `locals.runtime`: la capa 2 es la
 *   única fuente de verdad (`EnvironmentFile` de systemd), así que tiene que
 *   pisar lo que quedó compilado en el build (capa 1). Si el build se hizo con
 *   el `.env` de otra clínica, ese `.env` no puede secuestrar el runtime.
 * - Netlify Functions corre en Node y tampoco inyecta `locals.runtime`: lee
 *   sus variables del proyecto por `process.env` (capa 2), igual que el VPS.
 */
export const SERVER_ENV_PRECEDENCE = ["import.meta.env", "process.env", "locals.runtime.env"] as const;

/** Copia a `out` sólo los valores string de `source` (ignora undefined/números). */
function assignStringEntries(out: Env, source: unknown): void {
  if (typeof source !== "object" || source === null) return;
  for (const [k, v] of Object.entries(source)) {
    if (typeof v === "string") out[k] = v;
  }
}

/**
 * `process.env` del proceso actual, o `{}` donde no exista.
 * En `workerd` el global `process` no está definido (`typeof` no lanza) y
 * además el acceso va envuelto por si el runtime lo define a medias.
 */
function processEnvSource(): Record<string, string | undefined> {
  try {
    if (typeof process === "undefined" || !process || !process.env) return {};
    return process.env;
  } catch {
    return {};
  }
}

export function serverEnv(locals: unknown, metaEnv: Record<string, unknown> | undefined): Env {
  const out: Env = {};
  // Capas en el orden declarado en SERVER_ENV_PRECEDENCE: la última gana.
  // `import.meta.env` puede no existir en el bundle de Node: se guarda.
  assignStringEntries(out, metaEnv);
  assignStringEntries(out, processEnvSource());
  const runtime = (locals as { runtime?: { env?: Env } } | undefined)?.runtime;
  assignStringEntries(out, runtime?.env);
  return out;
}

/**
 * `?test=1` en la URL del ENDPOINT marca el lead como prueba.
 *
 * El formulario ya manda `test` en el cuerpo cuando la query está en la URL de
 * la PÁGINA (`src/lib/lead.ts`, `buildLeadPayload`), pero un alta directa al
 * endpoint (`POST /api/lead?test=1`, la forma de probar en producción) no pasa
 * por ese cliente y el flag se perdía: el aviso salía SIN el prefijo 🧪 y se
 * entregaba al buzón de la clínica. Medido en producción el 2026-11-07.
 *
 * Misma regla que el cliente y que `?diag=1`: sólo el valor `1` activa;
 * cualquier otro valor deja el lead como normal.
 */
export function isTestRequest(request: Request): boolean {
  try {
    return new URL(request.url).searchParams.get("test") === "1";
  } catch {
    return false;
  }
}

/**
 * `?test=1&smoke=1` en la URL del ENDPOINT: corrida del smoke.
 *
 * Exige la pareja: con `smoke=1` a secas NO se activa nada, para que el
 * parámetro no sirva de interruptor de silencio sobre un lead real. En el
 * cuerpo se reenvían las dos marcas y `validateLead` vuelve a comprobar la
 * pareja, porque el cliente puede escribir el cuerpo a mano.
 */
export function isSmokeRequest(request: Request): boolean {
  try {
    const params = new URL(request.url).searchParams;
    return params.get("smoke") === "1" && params.get("test") === "1";
  } catch {
    return false;
  }
}

/** El cuerpo del alta con las marcas que llegan por la URL del endpoint. */
function entradaDelEndpoint(
  request: Request,
  body: unknown,
): Parameters<typeof handleLeadRequest>[0] {
  const entrada = body as Parameters<typeof handleLeadRequest>[0];
  // Las dos marcas pueden llegar por la URL del endpoint O en el cuerpo: el
  // cliente del smoke las pone en el cuerpo (`buildLeadPayload`), y exigirlas
  // sólo en la URL del endpoint hacía que en local se enviaran los avisos: el
  // navegador hace POST a `/api/lead` a secas y aquí se descartaba el `smoke`
  // del cuerpo, así que cada corrida local gastaba la cuota de Brevo (pasó el
  // 2026-12-06: una ráfaga de avisos de prueba al buzón interno).
  const smoke = isSmokeRequest(request) || (entrada.test === true && entrada.smoke === true);
  if (!isTestRequest(request) && entrada.test !== true) return entrada;
  return smoke ? { ...entrada, test: true, smoke: true } : { ...entrada, test: true };
}

export const POST: APIRoute = async ({ request, locals, clientAddress }) => {
  // A native form submit (no JS, or the script failed) sends
  // `application/x-www-form-urlencoded` and expects a page back, not JSON.
  // Without this the patient dead-ends on a 404 and the lead is lost.
  const contentType = request.headers.get("content-type") ?? "";
  const esFormularioNativo = contentType.includes("application/x-www-form-urlencoded");
  let body: unknown;
  try {
    if (esFormularioNativo) {
      const datos = await request.formData();
      body = Object.fromEntries([...datos.entries()].map(([k, v]) => [k, typeof v === "string" ? v : ""]));
    } else {
      body = await request.json();
    }
  } catch {
    return Response.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const clinic = (body as { clinic?: unknown })?.clinic;
  const adapter = typeof clinic === "string" ? adapterFor(clinic) : undefined;
  if (!adapter) {
    return Response.json({ ok: false, error: "unknown_clinic" }, { status: 400 });
  }
  const result = await handleLeadRequest(
    // El flag de prueba de la URL del endpoint entra por el MISMO camino que el
    // del cuerpo (`validateLead` → `row.test`): una sola decisión, la de
    // siempre, sobre quién recibe el aviso. `?test=1` manda sobre el cuerpo,
    // así un lead de prueba nunca puede colarse al buzón del cliente.
    // `smoke=1` viaja en la misma marca y sólo si la URL trae también `test=1`.
    entradaDelEndpoint(request, body),
    serverEnv(locals, import.meta.env as Record<string, unknown>),
    adapter,
    { ip: clientAddress },
  );
  // La escritura dentalara ya lleva valores+formato en UN solo
  // batchUpdate ("a la primera"): no hay tarea diferida que drenar.
  if (esFormularioNativo) {
    // El navegador está esperando una página: se le manda al destino.
    const destino =
      typeof result.json?.redirect === "string" && result.json.redirect.startsWith("/")
        ? result.json.redirect
        : "/gracias?lead_ok=0";
    return new Response(null, { status: 303, headers: { location: destino } });
  }
  return Response.json(result.json, { status: result.status });
};
