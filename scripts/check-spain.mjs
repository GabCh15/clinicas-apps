/**
 * Comprueba, DESDE NODOS ESPAÑOLES, si un operador alcanza Cloudflare y si en
 * ese mismo momento alcanza nuestro servidor propio.
 *
 * El monitor de cada 15 minutos (`check:uptime`) corre en un runner de GitHub,
 * fuera de España: ve el borde europeo desde fuera y por eso marca verde
 * mientras una usuaria española ve timeouts. Este script usa la API pública de
 * `check-host.net` para preguntar a sus nodos de España (`es1` Madrid, `es2`
 * Barcelona y los que aparezcan en `/nodes/hosts`) por tres TCP al 443:
 *
 *   1. Cloudflare europeo:  188.114.96.5:443
 *   2. nuestro servidor:    130.61.140.170:443
 *   3. referencia:          1.1.1.1:443
 *
 * La referencia distingue "el operador bloquea Cloudflare" de "el nodo está
 * caído": si tampoco alcanza 1.1.1.1, el nodo no sirve como evidencia.
 *
 * La API es asíncrona (crear la petición, consultar el resultado). Se hace UNA
 * sola tanda por ejecución —tres comprobaciones, una por destino— y se respeta
 * el intervalo entre creaciones. No hay reintentos: si check-host limita la
 * tasa responde 429 y la ejecución termina con código 2.
 *
 * Uso:
 *   npm run check:spain
 *   npm run check:spain -- --json informe.json
 *
 * Con `GITHUB_STEP_SUMMARY` definido añade la tabla al resumen del run. El
 * workflow `spain-check.yml` usa `--json` para abrir o actualizar una única
 * issue cuando `verdict === 'blocked'`.
 *
 * Exit codes: 0 sin bloqueo, 1 bloqueo o caída real, 2 la comprobación no pudo
 * terminar (red, tasa de check-host, informe no escribible).
 */

import { appendFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import {
  ISSUE_LABEL,
  ISSUE_TITLE,
  SPAIN_FALLBACK_NODES,
  SPAIN_TARGETS,
  buildSpainReport,
  parseCheckHostResult,
} from './spain-verdict.mjs'

const API = 'https://check-host.net'

/** check-host tarda segundos; ni una petición ni la espera deben colgar el run. */
export const FETCH_TIMEOUT_MS = 20000

/** Espera entre la creación de una comprobación y la siguiente (límite de tasa). */
export const CREATE_INTERVAL_MS = 1500

/** Sondeo de resultados: la API tarda en tenerlos todos. */
export const POLL_INTERVAL_MS = 3000

/**
 * Tope duro de espera por tanda; después se informa lo que haya. Con 3 s de
 * sondeo son como mucho veinte peticiones por destino, para no acercarse al
 * límite de tasa de `check-host.net` en una ejecución por hora.
 */
export const POLL_TIMEOUT_MS = 60000

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function describeError(error) {
  if (error?.name === 'TimeoutError') return `sin respuesta en ${FETCH_TIMEOUT_MS} ms`
  return error instanceof Error ? error.message : String(error)
}

async function apiGet(path, params = {}) {
  const url = new URL(path, API)
  for (const [key, value] of Object.entries(params)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      url.searchParams.append(key, item)
    }
  }
  const res = await fetch(url, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (res.status === 429) {
    throw new Error(
      'check-host.net limitó la tasa (HTTP 429); no se reintenta en esta ejecución',
    )
  }
  if (!res.ok) throw new Error(`${url.pathname} respondió HTTP ${res.status}`)
  return { body: await res.json(), url: url.href }
}

/**
 * Los nodos españoles que existen ahora mismo, según check-host. Si el
 * descubrimiento falla, se usan los dos conocidos para no perder la medida por
 * un endpoint auxiliar.
 */
export async function listSpainNodes() {
  try {
    const { body } = await apiGet('/nodes/hosts')
    const nodes = Object.entries(body?.nodes ?? {})
      .filter(([, info]) => info?.location?.[0] === 'es')
      .map(([node, info]) => {
        const city = info.location.slice(2).filter(Boolean).join(', ')
        return {
          node,
          location: city || info.location[1] || 'España',
          ip: info.ip ?? null,
          asn: info.asn ?? null,
        }
      })
      .sort((a, b) => a.node.localeCompare(b.node))
    if (nodes.length > 0) return nodes
    console.warn('check-host.net no listó nodos españoles; se usan los conocidos.')
  } catch (error) {
    console.warn(
      `no se pudieron descubrir los nodos españoles (${describeError(error)}); ` +
        'se usan los conocidos.',
    )
  }
  return SPAIN_FALLBACK_NODES.map((node) => ({
    node,
    location: 'España (sin descubrir)',
    ip: null,
    asn: null,
  }))
}

/** Crea una comprobación TCP contra un destino en todos los nodos españoles. */
async function createCheck(target, nodeNames) {
  const { body, url } = await apiGet('/check-tcp', {
    host: `${target.host}:${target.port}`,
    node: nodeNames,
  })
  if (body?.ok !== 1 || !body?.request_id) {
    throw new Error(`check-host.net rechazó ${target.host}:${target.port} (${url}): ${JSON.stringify(body)}`)
  }
  return { requestId: body.request_id, permanentLink: body.permanent_link ?? null }
}

async function fetchResults(requestId) {
  const { body } = await apiGet(`/check-result/${requestId}`)
  return body ?? {}
}

/**
 * Sondea hasta que cada nodo tenga al menos un resultado asentado (la API deja
 * `null` en intentos todavía pendientes). Al agotar el tope devuelve lo que
 * haya: `parseCheckHostResult` lo tratará como pendiente y el informe será
 * `inconclusive`, nunca un falso bloqueo.
 */
export async function waitForResults(requestId, nodeNames) {
  const deadline = Date.now() + POLL_TIMEOUT_MS
  let results = {}
  for (;;) {
    results = await fetchResults(requestId)
    const complete = nodeNames.every(
      (node) => parseCheckHostResult(results[node]).state !== 'pending',
    )
    if (complete) return results
    if (Date.now() >= deadline) {
      console.warn(
        `check-host.net no terminó la comprobación ${requestId} en ${POLL_TIMEOUT_MS} ms; ` +
          'se informa lo recibido.',
      )
      return results
    }
    await sleep(POLL_INTERVAL_MS)
  }
}

function shortProbe(probe) {
  if (!probe || probe.state === 'pending') return 'pendiente'
  if (probe.state === 'ok') return `ok ${probe.latencyMs}ms`
  return 'FALLA'
}

/** La tabla de nodos que se ve en la terminal y en el resumen del run. */
export function renderTextTable(report) {
  const header = ['Nodo', 'Ubicación', 'Cloudflare', 'Servidor', 'Referencia', 'Veredicto']
  const rows = report.nodes.map((node) => [
    node.node,
    node.location,
    shortProbe(node.probes.cloudflare),
    shortProbe(node.probes.server),
    shortProbe(node.probes.control),
    node.verdict,
  ])
  const widths = header.map((cell, index) =>
    Math.max(cell.length, ...rows.map((row) => row[index].length)),
  )
  const line = (cells) =>
    cells.map((cell, index) => String(cell).padEnd(widths[index])).join('  ').trimEnd()
  const lines = [line(header), line(widths.map((width) => '-'.repeat(width)))]
  for (const row of rows) lines.push(line(row))
  return lines.join('\n')
}

/** Los fallos concretos, con el motivo que dio el nodo, debajo de la tabla. */
function failureDetails(report) {
  const lines = []
  for (const node of report.nodes) {
    for (const target of SPAIN_TARGETS) {
      const probe = node.probes[target.id]
      if (probe?.state === 'fail') {
        lines.push(`  - ${node.node} · ${target.host}:${target.port}: ${probe.reason}`)
      }
    }
  }
  return lines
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
  const nodes = await listSpainNodes()
  const nodeNames = nodes.map((node) => node.node)
  console.log(`Nodos españoles: ${nodeNames.join(', ')}`)

  // UNA tanda: tres comprobaciones, una por destino, con pausa entre creaciones.
  const checks = []
  for (const target of SPAIN_TARGETS) {
    if (checks.length > 0) await sleep(CREATE_INTERVAL_MS)
    const check = await createCheck(target, nodeNames)
    checks.push({ target, ...check })
    console.log(
      `check-host.net ${target.host}:${target.port} → ${check.permanentLink ?? check.requestId}`,
    )
  }

  const settled = await Promise.all(
    checks.map(async (check) => ({
      target: check.target,
      results: await waitForResults(check.requestId, nodeNames),
    })),
  )
  const resultsByTarget = Object.fromEntries(
    settled.map(({ target, results }) => [target.id, results]),
  )
  const links = Object.fromEntries(
    checks.map((check) => [check.target.id, check.permanentLink ?? '']),
  )

  const rows = nodes.map((node) => ({
    ...node,
    probes: Object.fromEntries(
      SPAIN_TARGETS.map((target) => [target.id, resultsByTarget[target.id]?.[node.node] ?? null]),
    ),
  }))
  const report = buildSpainReport(rows, new Date(), links)

  console.log(`\n${renderTextTable(report)}\n`)
  const failures = failureDetails(report)
  if (failures.length > 0) {
    console.log('Fallos por nodo:')
    console.log(failures.join('\n'))
    console.log('')
  }
  console.log(`Veredicto: ${report.verdictLabel}`)
  if (report.blockLine) console.log(report.blockLine)

  writeRunSummary(report)
  if (options.jsonPath) writeFileSync(options.jsonPath, `${JSON.stringify(report, null, 2)}\n`)

  if (report.verdict === 'blocked') {
    console.error(
      `\nBloqueo en España detectado. La issue "${ISSUE_TITLE}" (etiqueta ${ISSUE_LABEL}) ` +
        'se abre o actualiza con la tabla y los resultados crudos.',
    )
    process.exitCode = 1
    return
  }
  if (report.verdict === 'both-down' || report.verdict === 'server-down') {
    console.error(`\n${report.verdictLabel}. No hay evidencia de bloqueo de Cloudflare.`)
    process.exitCode = 1
    return
  }
  if (report.verdict === 'inconclusive') {
    console.error(
      '\nSin conclusión: al menos un nodo no alcanza ni la referencia 1.1.1.1. ' +
        'No se toca la issue de bloqueo.',
    )
    process.exitCode = 2
  }
}

const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url
if (isMain) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(
      `comprobación desde España interrumpida: ${error instanceof Error ? error.message : error}`,
    )
    process.exit(2)
  })
}
