import type { APIRoute } from "astro";
import { handlePequeCumpleRequest } from "../../../functions/api/peque-cumple";
import type { Env } from "../../../functions/api/adapters/base";

export const prerender = false;

function serverEnv(locals: unknown, metaEnv: Record<string, unknown>): Env {
  const runtime = (locals as { runtime?: { env?: Env } } | undefined)?.runtime;
  const out: Env = {};
  // Mismo patrón que src/pages/api/lead.ts: .env + build-time vars vía
  // import.meta.env, process.env en node y runtime env en workerd.
  for (const [k, v] of Object.entries(metaEnv)) {
    if (typeof v === "string") out[k] = v;
  }
  try {
    for (const [k, v] of Object.entries(process.env)) {
      if (typeof v === "string" && !(k in out)) out[k] = v;
    }
  } catch {
    // workerd has no process.env — fall through to runtime env
  }
  if (runtime?.env) {
    for (const [k, v] of Object.entries(runtime.env)) {
      if (typeof v === "string") out[k] = v;
    }
  }
  return out;
}

export const POST: APIRoute = async ({ request, locals }) => {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const result = await handlePequeCumpleRequest(
    body,
    serverEnv(locals, import.meta.env as Record<string, unknown>),
  );
  return Response.json(result.json, { status: result.status });
};
