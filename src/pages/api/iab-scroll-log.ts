import type { APIRoute } from "astro";
import {
  createServiceAccountJwt,
  ensureHeaderAndAppend,
  requestAccessToken,
  resolveSheetsFetch,
} from "../../../functions/api/adapters/sheets";
import {
  SANCHEZ_ARRANZ_SHEET_ID_DEFAULT,
  serviceAccountFrom,
} from "../../../functions/api/adapters/sanchez-arranz";
import type { Env } from "../../../functions/api/adapters/base";

export const prerender = false;

const TAB = "IAB_DEBUG";
const HEADER = ["FECHA", "PAGE", "UA", "HREF", "TIMELINE", "MAX_Y", "RESIZES", "FOCUS", "TRAPS"];

// Buffer en memoria (por instancia; el Sheet es la fuente durable).
const recent: Array<Record<string, unknown>> = [];
const MAX_KEPT = 50;
let lastSheet = "never";

function serverEnv(locals: unknown, metaEnv: Record<string, unknown>): Env {
  const runtime = (locals as { runtime?: { env?: Env } } | undefined)?.runtime;
  const out: Env = {};
  for (const [k, v] of Object.entries(metaEnv)) {
    if (typeof v === "string") out[k] = v;
  }
  try {
    for (const [k, v] of Object.entries(process.env)) {
      if (typeof v === "string" && !(k in out)) out[k] = v;
    }
  } catch {
    // workerd has no process.env
  }
  if (runtime?.env) {
    for (const [k, v] of Object.entries(runtime.env)) {
      if (typeof v === "string") out[k] = v;
    }
  }
  return out;
}

interface Evt {
  t?: unknown;
  w?: unknown;
  y?: unknown;
  h?: unknown;
  d?: unknown;
  hash?: unknown;
  a?: unknown;
}

export const POST: APIRoute = async ({ request, locals }) => {
  let body: { page?: string; ua?: string; href?: string; traps?: string; ev?: Evt[] };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return new Response(JSON.stringify({ ok: false }), { status: 400 });
  }
  const ev = Array.isArray(body.ev) ? body.ev.slice(0, 60) : [];
  const at = new Date().toISOString();
  recent.push({ at, page: body.page, href: body.href, ua: body.ua, ev });
  while (recent.length > MAX_KEPT) recent.shift();

  // NOTA 2026-10-02: prefijo `'` para que Sheets no trague como fórmula las
  // celdas que empiezan por `+2000ms` (daba #ERROR! y se perdía la fila).
  // Nunca rompe la respuesta: la página no debe notar este logger.
  const timeline = ev
    .slice(0, 10)
    .map((e) => `${e.w}@${e.t}y=${e.y}h=${e.h}d=${e.d}${e.hash ? `#${e.hash}` : ""}[${e.a}]`)
    .join(" | ")
    .slice(0, 900);
  const maxY = ev.reduce((m, e) => Math.max(m, Number(e.y) || 0), 0);
  const resizes = ev.filter((e) => e.w === "resize").length;
  const focus = ev.map((e) => String(e.a ?? "")).find((a) => a && a !== "BODY#" && a !== "none") ?? "";
  const row = [
    at,
    String(body.page ?? ""),
    String(body.ua ?? "").slice(0, 120),
    String(body.href ?? "").slice(0, 200),
    timeline ? `'${timeline}` : timeline,
    String(maxY),
    String(resizes),
    focus.slice(0, 60),
    String(body.traps ?? "").slice(0, 500),
  ];
  try {
    const env = serverEnv(locals, import.meta.env as Record<string, unknown>);
    // La hoja vive en el código: ya no depende de una variable del despliegue.
    const sheetId = SANCHEZ_ARRANZ_SHEET_ID_DEFAULT;
    {
      const sa = serviceAccountFrom(env);
      const fetchFn = resolveSheetsFetch();
      const jwt = await createServiceAccountJwt(sa.clientEmail, sa.privateKey);
      const token = await requestAccessToken(fetchFn, jwt);
      await ensureHeaderAndAppend({ fetchFn, accessToken: token, sheetId, tab: TAB, header: HEADER, row });
      lastSheet = `ok:${at}`;
    }
  } catch (e) {
    lastSheet = `error:${e instanceof Error ? e.message.slice(0, 80) : "?"}`;
  }

  return new Response(JSON.stringify({ ok: true, sheets: lastSheet }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
};

// Lector de diagnóstico (buffer local + estado del volcado al Sheet).
export const GET: APIRoute = async ({ request }) => {
  const key = new URL(request.url).searchParams.get("key") ?? "";
  if (key !== "iab-debug") {
    return new Response(JSON.stringify({ ok: false }), { status: 403 });
  }
  return new Response(
    JSON.stringify({ ok: true, count: recent.length, sessions: recent.slice(-10), sheets: lastSheet }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
};
