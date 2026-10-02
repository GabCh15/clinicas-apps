import type { APIRoute } from "astro";

export const prerender = false;

// Buffer en memoria con las últimas sesiones (por instancia; suficiente para
// la ventana de prueba manual: se abre la landing y se lee enseguida).
const recent: Array<Record<string, unknown>> = [];
const MAX_KEPT = 50;

// Logger fantasma del salto en WebView Meta: solo observa y loguea.
// Cero cambio visual y cero cambio de comportamiento (no toca scroll,
// foco, estilos ni DOM). Ver odd/tasks/viewport-inapp-fix.md.
export const POST: APIRoute = async ({ request }) => {
  try {
    const body = (await request.json()) as {
      page?: string;
      ua?: string;
      href?: string;
      ev?: Array<Record<string, unknown>>;
    };
    const ev = Array.isArray(body.ev) ? body.ev.slice(0, 60) : [];
    recent.push({ at: new Date().toISOString(), page: body.page, href: body.href, ua: body.ua, ev });
    while (recent.length > MAX_KEPT) recent.shift();
    console.log(
      `[iab-scroll-log] page=${body.page ?? '?'} href=${(body.href ?? '?').slice(0, 160)} ua=${(body.ua ?? '?').slice(0, 120)}`
    );
    for (const e of ev) {
      console.log(
        `  t=${e.t} ${e.w} scrollY=${e.y} innerH=${e.h} docH=${e.d} hash=${e.hash} active=${e.a}`
      );
    }
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  } catch {
    return new Response(JSON.stringify({ ok: false }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
  }
};

// Lector para el diagnóstico: devuelve las últimas sesiones capturadas.
// Solo datos de telemetría del salto (scroll/resize/foco), sin PII de leads.
export const GET: APIRoute = async ({ request }) => {
  const key = new URL(request.url).searchParams.get('key') ?? '';
  if (key !== 'iab-debug') {
    return new Response(JSON.stringify({ ok: false }), { status: 403 });
  }
  return new Response(JSON.stringify({ ok: true, count: recent.length, sessions: recent.slice(-10) }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
};
