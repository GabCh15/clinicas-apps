/**
 * Comprueba que cada landing de clínica esté disponible AHORA, y lo deja escrito
 * para poder mirar atrás la próxima vez que alguien diga que no le carga.
 *
 * Run it by hand with `npm run check:uptime`, or let the scheduled workflow do
 * it every 15 minutes. It never mutates anything and needs no credentials: it
 * reads DNS over DoH and asks each host for its own page.
 *
 * Cada clínica se comprueba dos veces: por su dominio propio y por su
 * `*.pages.dev` equivalente. De cada comprobación se registran el estado HTTP,
 * la latencia y las IPs a las que resuelve, porque el incidente del 2026-11-07
 * no se explica por un 200: el mismo host carga desde Barcelona y agota la
 * conexión desde otra red, y lo único que distingue esos dos casos en el
 * momento del fallo es a qué par de IPs se está conectando el visitante. Esto
 * vigila disponibilidad; la regla de configuración DNS la vigila `audit:dns`.
 *
 * Las comprobaciones por nombre solo ven el rango de borde que resuelve el
 * resolutor de quien las ejecuta, y el runner de GitHub está fuera de Europa:
 * nunca vería caído el borde europeo. Por eso, además, se abre un TCP al 443
 * de una IP fija de CADA rango de borde (`EDGE_RANGES`): si una usuaria de
 * Lleida no alcanza `188.114.96.5` mientras el sitio responde por `172.66.x`,
 * el fallo de rango aparece como incidencia aunque las landings den 200.
 *
 * Sin reintentos y con timeouts cortos: una comprobación tarda segundos, no
 * minutos, para no gastar minutos de Actions.
 *
 * Uso:
 *   npm run check:uptime
 *   npm run check:uptime -- --json informe.json
 *
 * Cuando corre dentro de GitHub Actions (con `GITHUB_STEP_SUMMARY` definido),
 * añade la tabla de resultados al resumen del run. `--json` escribe el informe
 * completo, con la misma tabla en markdown, para que el workflow abra o
 * actualice una sola issue con él.
 *
 * Exit codes: 0 todo responde, 1 alguna comprobación falla,
 * 2 la comprobación no pudo terminar (por ejemplo, no se pudo escribir el informe).
 */

import { appendFileSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { pathToFileURL } from 'node:url'
import { AUDITED_HOSTS, fqdn } from './dns-expectations.mjs'

const DOH = 'https://dns.google/resolve'

/** Una conexión que no contesta en este tiempo cuenta como caída. */
export const FETCH_TIMEOUT_MS = 8000

/** Lo mismo para el TCP de un rango de borde: ni un segundo más. */
export const TCP_TIMEOUT_MS = FETCH_TIMEOUT_MS

/** Por encima de esto la respuesta sigue siendo válida, pero queda marcada lenta. */
export const SLOW_MS = 3000

/**
 * Los dos rangos desde los que Cloudflare sirve las landings, con una IP fija
 * de cada uno. No se resuelven por nombre: la gracia es medir el alcance de
 * cada rango por separado, que es justo lo que el DNS del runner no distingue.
 *
 * - `188.114.96.0/22` (CLOUDFLARENET-EU): lo que devuelven los resolutores
 *   europeos; es el rango que la usuaria de Lleida no alcanzaba.
 * - `172.66.x`: lo que devuelven los resolutores fuera de Europa (y el runner).
 */
export const EDGE_RANGES = [
  { range: 'borde europeo', ip: '188.114.96.5', block: '188.114.96.0/22' },
  { range: 'borde fuera de Europa', ip: '172.66.45.33', block: '172.66.x' },
]

/**
 * Decide si una comprobación pasa. Pure, so it can be tested without a
 * network: the check only supplies what DNS answered and what HTTPS replied.
 *
 * - sin respuestas A ⇒ falla (no hay evidencia de a dónde fue la visita);
 * - sin respuesta HTTP ⇒ falla;
 * - estado distinto del esperado ⇒ falla;
 * - lento ⇒ pasa, marcado como lento.
 *
 * @param {{ ips?: string[]|null, status?: number|string|null, latencyMs?: number|null, expect: number|string, error?: string, dnsError?: string, slowMs?: number }} probe
 * @returns {{ ok: boolean, slow: boolean, reason: string }}
 */
export function classify({
  ips,
  status,
  latencyMs,
  expect,
  error,
  dnsError,
  slowMs = SLOW_MS,
}) {
  if (!ips || ips.length === 0) {
    return {
      ok: false,
      slow: false,
      reason: dnsError ? `no resuelve (${dnsError})` : 'no resuelve (sin respuestas A en DNS)',
    }
  }
  if (status === null || status === undefined) {
    return { ok: false, slow: false, reason: `sin respuesta${error ? `: ${error}` : ''}` }
  }
  const got = String(status)
  const want = String(expect)
  if (got !== want) {
    return { ok: false, slow: false, reason: `responde ${got} y se esperaba ${want}` }
  }
  if (typeof latencyMs === 'number' && latencyMs > slowMs) {
    return {
      ok: true,
      slow: true,
      reason: `responde ${got} pero lento (${latencyMs} ms, umbral ${slowMs} ms)`,
    }
  }
  return { ok: true, slow: false, reason: '' }
}

/**
 * Decide si un rango de borde es alcanzable. Pure, como `classify`: la
 * comprobación solo aporta si el TCP al 443 abrió y cuánto tardó.
 *
 * - sin conexión (timeout, rechazo) ⇒ falla, y el motivo dice que fue el 443;
 * - conecta pero lento ⇒ pasa, marcado como lento.
 *
 * @param {{ connected?: boolean|null, latencyMs?: number|null, error?: string, slowMs?: number }} probe
 * @returns {{ ok: boolean, slow: boolean, reason: string }}
 */
export function classifyEdge({ connected, latencyMs, error, slowMs = SLOW_MS }) {
  if (connected !== true) {
    return {
      ok: false,
      slow: false,
      reason: `sin conexión TCP al 443${error ? `: ${error}` : ''}`,
    }
  }
  if (typeof latencyMs === 'number' && latencyMs > slowMs) {
    return {
      ok: true,
      slow: true,
      reason: `conecta pero lento (${latencyMs} ms, umbral ${slowMs} ms)`,
    }
  }
  return { ok: true, slow: false, reason: '' }
}

/**
 * Los destinos de la comprobación: cada host auditado y su proyecto de Pages.
 * Se derivan de `AUDITED_HOSTS` para no mantener dos listas de clínicas: si
 * aparece una clínica nueva en la regla DNS, también se vigila su uptime.
 */
export function buildTargets(hosts = AUDITED_HOSTS) {
  return hosts.flatMap(({ host, project, expect }) => {
    const hostname = fqdn(host)
    return [
      { kind: 'host', label: hostname, url: `https://${hostname}/`, expect: String(expect) },
      {
        kind: 'pages',
        label: `${project}.pages.dev`,
        url: `https://${project}.pages.dev/`,
        expect: String(expect),
      },
    ]
  })
}

/**
 * Los dos rangos de borde, como destinos más: misma forma que los demás, con
 * `kind: 'edge'` para que el resumen los distinga de las comprobaciones por
 * nombre y una etiqueta que ya dice el puerto.
 */
export function buildEdgeTargets(edges = EDGE_RANGES) {
  return edges.map(({ range, ip, block }) => ({
    kind: 'edge',
    range,
    ip,
    block,
    port: 443,
    label: `${ip}:443`,
    ips: [],
    expect: null,
  }))
}

/** Todo lo que se comprueba: las landings por nombre y los rangos de borde. */
export function buildAllTargets({ hosts = AUDITED_HOSTS, edges = EDGE_RANGES } = {}) {
  return [...buildTargets(hosts), ...buildEdgeTargets(edges)]
}

async function resolveIps(name) {
  const res = await fetch(`${DOH}?name=${encodeURIComponent(name)}&type=A`, {
    headers: { accept: 'application/dns-json' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`DoH HTTP ${res.status}`)
  const body = await res.json()
  // Status 3 es NXDOMAIN: no hay respuestas A, pero la consulta sí funcionó.
  if (body.Status !== 0) return []
  return (body.Answer ?? []).filter((a) => a.type === 1).map((a) => a.data)
}

function describeError(error) {
  if (error?.name === 'TimeoutError') return `sin respuesta en ${FETCH_TIMEOUT_MS} ms`
  return error instanceof Error ? error.message : String(error)
}

/** Pide la página sin seguir redirecciones, para ver el estado real de la landing. */
async function probe(url) {
  const started = performance.now()
  try {
    const res = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })
    // Basta con las cabeceras: el incidente es de conexión, no de cuerpo.
    await res.body?.cancel()
    return { status: String(res.status), latencyMs: Math.round(performance.now() - started) }
  } catch (error) {
    return {
      status: null,
      latencyMs: Math.round(performance.now() - started),
      error: describeError(error),
    }
  }
}

/** Abre el TCP al 443 de una IP fija y mide cuánto tarda en conectar. */
function probeTcp(ip, port) {
  const started = performance.now()
  return new Promise((resolve) => {
    const socket = connect({ host: ip, port })
    let settled = false
    const finish = (result) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve({ ...result, latencyMs: Math.round(performance.now() - started) })
    }
    socket.setTimeout(TCP_TIMEOUT_MS)
    socket.once('connect', () => finish({ connected: true }))
    socket.once('timeout', () =>
      finish({ connected: false, error: `sin conexión en ${TCP_TIMEOUT_MS} ms (timeout)` }),
    )
    socket.once('error', (error) =>
      finish({
        connected: false,
        error: error?.code ? `${error.code}: ${error.message}` : String(error?.message ?? error),
      }),
    )
  })
}

async function checkEdge(target) {
  const tcp = await probeTcp(target.ip, target.port)
  const verdict = classifyEdge({
    connected: tcp.connected,
    latencyMs: tcp.latencyMs,
    error: tcp.error,
  })
  return {
    ...target,
    status: null,
    connected: tcp.connected,
    latencyMs: tcp.latencyMs,
    ok: verdict.ok,
    slow: verdict.slow,
    detail: verdict.reason,
  }
}

async function checkTarget(target) {
  let ips = []
  let dnsError
  const dns = resolveIps(target.label).then(
    (answers) => {
      ips = answers
    },
    (error) => {
      dnsError = describeError(error)
    },
  )
  const [http] = await Promise.all([probe(target.url), dns])
  const verdict = classify({
    ips,
    status: http.status,
    latencyMs: http.latencyMs,
    expect: target.expect,
    error: http.error,
    dnsError,
  })
  return {
    ...target,
    ips,
    status: http.status,
    latencyMs: http.latencyMs,
    ok: verdict.ok,
    slow: verdict.slow,
    detail: verdict.reason,
  }
}

/** Los rangos que no se alcanzaron: la issue única nombra el rango afectado. */
export function affectedRanges(targets) {
  return targets
    .filter((t) => t.kind === 'edge' && !t.ok)
    .map(({ ip, range, block, detail }) => ({ ip, range, block, reason: detail }))
}

export function buildReport(results, checkedAt = new Date().toISOString()) {
  const failed = results.filter((t) => !t.ok).length
  const report = {
    checkedAt,
    total: results.length,
    failed,
    edgeFailures: affectedRanges(results),
    targets: results,
  }
  report.markdown = renderMarkdown(report)
  return report
}

/** Cómo se llama cada comprobación en el resumen. */
function kindLabel(target) {
  if (target.kind === 'edge') return target.range
  return target.kind === 'host' ? 'landing' : 'pages.dev'
}

/** La columna IPs: en un rango de borde se nombra el bloque que se tocó. */
function ipsLabel(target) {
  if (target.kind === 'edge') return target.block
  return target.ips.length > 0 ? target.ips.join(', ') : '—'
}

/** La tabla que se ve en el run y en la issue: estado, latencia e IPs, sin adornos. */
export function renderMarkdown(report) {
  const heading =
    report.failed === 0
      ? `Comprobaciones OK: ${report.total} de ${report.total} responden`
      : `Comprobaciones con fallos: ${report.failed} de ${report.total}`
  const lines = [
    `## ${heading}`,
    '',
    `Comprobado: \`${report.checkedAt}\``,
    '',
    '| Destino | Tipo | Estado | Latencia | IPs | Resultado |',
    '| --- | --- | --- | --- | --- | --- |',
  ]
  for (const t of report.targets) {
    const status = t.kind === 'edge' ? (t.connected ? 'conecta' : 'sin conexión') : (t.status ?? 'sin respuesta')
    const latency = typeof t.latencyMs === 'number' ? `${t.latencyMs} ms` : '—'
    const result = t.ok ? (t.slow ? `lento (${t.detail})` : 'ok') : t.detail
    lines.push(
      `| \`${t.label}\` | ${kindLabel(t)} | ` +
        `${status} | ${latency} | ${ipsLabel(t)} | ${result} |`,
    )
  }
  const ranges = report.edgeFailures ?? affectedRanges(report.targets)
  if (ranges.length > 0) {
    lines.push('', '### Rangos de borde sin alcanzar', '')
    for (const { ip, range, block, reason } of ranges) {
      lines.push(`- \`${ip}:443\` (${range}, ${block}): ${reason}`)
    }
  }
  return lines.join('\n')
}

function printTable(report) {
  const width = Math.max(...report.targets.map((t) => t.label.length))
  for (const t of report.targets) {
    const mark = t.ok ? (t.slow ? 'LENTO' : 'ok   ') : 'FALLA'
    const status = String(
      t.kind === 'edge' ? (t.connected ? 'conecta' : 'sin conexión') : (t.status ?? '—'),
    ).padEnd(5)
    const latency = `${t.latencyMs ?? '—'} ms`.padStart(8)
    const ips = t.kind === 'edge' ? t.block : t.ips.length > 0 ? t.ips.join(', ') : 'sin IPs'
    const detail = t.detail ? `  ${t.detail}` : ''
    console.log(`${mark} ${t.label.padEnd(width)}  ${status}${latency}  ${ips}${detail}`)
  }
}

function writeRunSummary(report) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY
  if (!summaryPath) return
  appendFileSync(summaryPath, `${report.markdown}\n`)
}

/** `--json <ruta>` es la única opción: el workflow la usa para la issue. */
function parseArgs(argv) {
  const options = { jsonPath: null }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--json') {
      options.jsonPath = argv[i + 1]
      if (!options.jsonPath) throw new Error('--json necesita una ruta')
      i += 1
    } else {
      throw new Error(`opción desconocida: ${arg} (usa --json <ruta>)`)
    }
  }
  return options
}

async function main(argv) {
  const options = parseArgs(argv)
  const results = await Promise.all(
    buildAllTargets().map((target) =>
      target.kind === 'edge' ? checkEdge(target) : checkTarget(target),
    ),
  )
  const report = buildReport(results)

  printTable(report)
  writeRunSummary(report)
  if (options.jsonPath) writeFileSync(options.jsonPath, `${JSON.stringify(report, null, 2)}\n`)

  if (report.failed > 0) {
    console.error(
      `\n${report.failed} de ${report.total} comprobaciones fallan. ` +
        'El detalle (estado, latencia e IPs) está en la tabla de arriba.',
    )
    for (const { ip, range, block, reason } of report.edgeFailures) {
      console.error(`Rango sin alcanzar: ${ip}:443 (${range}, ${block}): ${reason}`)
    }
    process.exitCode = 1
    return
  }
  console.log(`\n${report.total} de ${report.total} comprobaciones responden.`)
}

const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url
if (isMain) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(
      `comprobación de uptime interrumpida: ${error instanceof Error ? error.message : error}`,
    )
    process.exit(2)
  })
}
