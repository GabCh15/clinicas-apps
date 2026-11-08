/**
 * Decisión de "bloqueo en España", sin red y sin efectos.
 *
 * El monitor de uptime corre desde los runners de GitHub, que están fuera de
 * España: mide si el borde europeo de Cloudflare responde desde allí, no si un
 * operador español lo bloquea. Este módulo interpreta lo que devuelven los
 * nodos españoles de `check-host.net` y decide si hay evidencia de bloqueo:
 *
 * - Cloudflare no responde y el servidor propio SÍ ⇒ `cloudflare-blocked`;
 * - Cloudflare y el servidor propio no responden ⇒ `both-down`;
 * - todo responde ⇒ `ok`.
 *
 * La referencia `1.1.1.1` separa un bloqueo de Cloudflare de un nodo caído: si
 * tampoco alcanza la referencia, el nodo no sirve como evidencia y el caso es
 * `node-down` (globalmente `inconclusive`). Sin esta tercera columna, un nodo
 * caído se confundiría con un bloqueo del operador.
 *
 * Todo lo de acá se prueba con datos fijos en `tests/check-spain.test.ts`.
 */

/** La hora que se escribe en la issue es la de España, no la del runner. */
export const SPAIN_TIME_ZONE = 'Europe/Madrid'

/** La issue única. Se busca por etiqueta y se reutiliza siempre la misma. */
export const ISSUE_TITLE = '[spain] Operadores españoles sin acceso a Cloudflare'
export const ISSUE_LABEL = 'incidencia-espana'

/**
 * Los tres destinos de cada nodo español. Las IPs son fijas a propósito: el
 * DNS del nodo no distingue "Cloudflare caído" de "Cloudflare bloqueado", y el
 * servidor propio tiene IP dedicada (`prueba-*.publiparadentistas.com`).
 */
export const SPAIN_TARGETS = [
  { id: 'cloudflare', label: 'Cloudflare (borde europeo)', host: '188.114.96.5', port: 443 },
  { id: 'server', label: 'servidor propio', host: '130.61.140.170', port: 443 },
  { id: 'control', label: 'referencia', host: '1.1.1.1', port: 443 },
]

/** Si no se pueden descubrir nodos, estos son los españoles conocidos. */
export const SPAIN_FALLBACK_NODES = [
  'es1.node.check-host.net',
  'es2.node.check-host.net',
]

const VERDICT_LABELS = {
  blocked: 'bloqueo en España: Cloudflare no responde y el servidor propio sí',
  'both-down': 'Cloudflare y el servidor propio caídos',
  'server-down': 'el servidor propio no responde (Cloudflare sí)',
  inconclusive: 'sin conclusión: la referencia del nodo no responde',
  ok: 'sin bloqueo: Cloudflare y el servidor propio responden desde España',
}

const NODE_VERDICT_LABELS = {
  'cloudflare-blocked': 'bloqueo de Cloudflare',
  'both-down': 'ambos caídos',
  'server-down': 'servidor propio caído',
  'node-down': 'nodo sin referencia',
  inconclusive: 'sin resultado',
  ok: 'ok',
}

/**
 * Normaliza una respuesta cruda de `check-host.net` para un nodo y un destino.
 *
 * Formas documentadas y observadas:
 *   [{ time: 0.03, address: "1.2.3.4" }]  → conecta
 *   [{ error: "Connection timed out" }]  → no conecta
 *   [{ message: "Connect timeout" }]     → no conecta (misma cosa, otro nombre)
 *   [null, { message: "..." }]           → un intento pendiente no oculta el fallo
 *   null / [] / [null]                    → todavía no hay resultado
 *
 * @param {unknown} raw
 * @returns {{ state: 'ok'|'fail'|'pending', ok: boolean|null, latencyMs: number|null, reason: string, raw: unknown }}
 */
export function parseCheckHostResult(raw) {
  if (raw === null || raw === undefined) {
    return { state: 'pending', ok: null, latencyMs: null, reason: '', raw }
  }
  const entries = Array.isArray(raw) ? raw : [raw]
  const settled = entries.filter((entry) => entry !== null && entry !== undefined)
  if (settled.length === 0) {
    return { state: 'pending', ok: null, latencyMs: null, reason: '', raw }
  }

  const connected = settled.find((entry) => typeof entry?.time === 'number')
  if (connected) {
    return {
      state: 'ok',
      ok: true,
      latencyMs: Math.round(connected.time * 1000),
      reason: '',
      raw,
    }
  }

  const failed = settled.find((entry) => entry?.error || entry?.message) ?? settled[0]
  const detail =
    failed?.error ??
    failed?.message ??
    (typeof failed === 'string' ? failed : JSON.stringify(failed))
  return {
    state: 'fail',
    ok: false,
    latencyMs: null,
    reason: `sin conexión TCP al 443: ${detail}`,
    raw,
  }
}

/**
 * Decide el veredicto de un nodo con las tres sondas ya normalizadas.
 *
 * @param {{ cloudflare: {state: string, ok: boolean|null, reason: string}, server: {state: string, ok: boolean|null, reason: string}, control: {state: string, ok: boolean|null, reason: string} }} probes
 * @returns {{ verdict: string, reason: string }}
 */
export function classifyNode({ cloudflare, server, control }) {
  const probes = { cloudflare, server, control }
  const pending = Object.entries(probes)
    .filter(([, probe]) => !probe || probe.state === 'pending')
    .map(([name]) => SPAIN_TARGETS.find((target) => target.id === name)?.label ?? name)
  if (pending.length > 0) {
    return {
      verdict: 'inconclusive',
      reason: `sin resultado de ${pending.join(', ')} en este nodo`,
    }
  }

  // Si el nodo no alcanza ni siquiera 1.1.1.1, el nodo (o su salida) está
  // caído: no hay evidencia de que el operador bloquee Cloudflare.
  if (control.ok !== true) {
    return {
      verdict: 'node-down',
      reason: `la referencia 1.1.1.1 no responde (${control.reason})`,
    }
  }

  if (cloudflare.ok !== true) {
    if (server.ok === true) {
      return {
        verdict: 'cloudflare-blocked',
        reason: `Cloudflare no responde (${cloudflare.reason}) y el servidor propio sí`,
      }
    }
    return {
      verdict: 'both-down',
      reason:
        `Cloudflare no responde (${cloudflare.reason}) ` +
        `y el servidor propio tampoco (${server.reason})`,
    }
  }

  if (server.ok !== true) {
    return {
      verdict: 'server-down',
      reason: `el servidor propio no responde (${server.reason}) aunque Cloudflare sí`,
    }
  }

  return { verdict: 'ok', reason: '' }
}

/**
 * Veredicto global: un solo nodo bloqueado ya es evidencia de bloqueo. Si no
 * hay bloqueo, "ambos caídos" y "servidor caído" siguen siendo incidencias.
 *
 * @param {{ verdict: string }[]} nodes
 * @returns {'blocked'|'both-down'|'server-down'|'inconclusive'|'ok'}
 */
export function overallVerdict(nodes) {
  if (!Array.isArray(nodes) || nodes.length === 0) return 'inconclusive'
  if (nodes.some((node) => node.verdict === 'cloudflare-blocked')) return 'blocked'
  if (nodes.some((node) => node.verdict === 'both-down')) return 'both-down'
  if (nodes.some((node) => node.verdict === 'server-down')) return 'server-down'
  if (nodes.some((node) => node.verdict === 'node-down' || node.verdict === 'inconclusive')) {
    return 'inconclusive'
  }
  return 'ok'
}

/** La hora `HH:MM` de España, que es la que se escribe en la issue y el resumen. */
export function madridTime(date = new Date()) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: SPAIN_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date)
}

function escapeCell(value) {
  return String(value).replaceAll('|', '\\|').replace(/\s*\n\s*/g, ' ')
}

function probeCell(probe) {
  if (!probe) return 'sin resultado'
  if (probe.state === 'ok') return `ok (${probe.latencyMs} ms)`
  if (probe.state === 'fail') return `**${escapeCell(probe.reason)}**`
  return 'sin resultado'
}

/**
 * Construye el informe completo a partir de las respuestas crudas por nodo.
 *
 * @param {{ node: string, location?: string, ip?: string|null, asn?: string|null, probes: Record<string, unknown> }[]} rows
 * @param {Date} [checkedAt]
 * @param {Record<string, string>} [links] enlaces permanentes de check-host por destino
 * @returns {any}
 */
export function buildSpainReport(rows, checkedAt = new Date(), links = {}) {
  const nodes = (rows ?? []).map((row) => {
    const probes = Object.fromEntries(
      SPAIN_TARGETS.map((target) => [target.id, parseCheckHostResult(row.probes?.[target.id])]),
    )
    const verdict = classifyNode(/** @type {any} */ (probes))
    return {
      node: row.node,
      location: row.location ?? '—',
      ip: row.ip ?? null,
      asn: row.asn ?? null,
      probes,
      verdict: verdict.verdict,
      reason: verdict.reason,
    }
  })

  const verdict = overallVerdict(nodes)
  const spainTime = madridTime(checkedAt)
  const blockedNodes = nodes
    .filter((node) => node.verdict === 'cloudflare-blocked')
    .map(({ node, location, reason }) => ({ node, location, reason }))

  const report = {
    checkedAt: checkedAt.toISOString(),
    spainTime,
    timeZone: SPAIN_TIME_ZONE,
    verdict,
    verdictLabel: VERDICT_LABELS[verdict],
    issueTitle: ISSUE_TITLE,
    issueLabel: ISSUE_LABEL,
    blockedNodes,
    nodes,
    rawResults: Object.fromEntries(
      (rows ?? []).map((row) => [
        row.node,
        {
          location: row.location ?? null,
          ip: row.ip ?? null,
          asn: row.asn ?? null,
          probes: Object.fromEntries(
            SPAIN_TARGETS.map((target) => [target.id, row.probes?.[target.id] ?? null]),
          ),
        },
      ]),
    ),
    links: links ?? {},
    blockLine: null,
  }

  if (verdict === 'blocked') {
    const names = blockedNodes.map((node) => node.node)
    report.blockLine =
      `operador español sin acceso a Cloudflare a las ${spainTime}; ` +
      `el servidor propio responde. Nodos: ${names.join(', ')}`
  }

  report.markdown = renderSpainMarkdown(report)
  return report
}

/**
 * La tabla que se ve en el run y en la issue: una fila por nodo español, con
 * los tres destinos, el veredicto y los resultados crudos.
 */
export function renderSpainMarkdown(report) {
  const lines = [
    `## ${report.verdictLabel} (${report.spainTime} en España)`,
    '',
    `Comprobado: \`${report.checkedAt}\` (${report.spainTime} ${report.timeZone})`,
  ]
  if (report.blockLine) lines.push('', `**${report.blockLine}**`)

  lines.push(
    '',
    `| Nodo | Ubicación | Cloudflare \`${SPAIN_TARGETS[0].host}:${SPAIN_TARGETS[0].port}\` | ` +
      `Servidor propio \`${SPAIN_TARGETS[1].host}:${SPAIN_TARGETS[1].port}\` | ` +
      `Referencia \`${SPAIN_TARGETS[2].host}:${SPAIN_TARGETS[2].port}\` | Veredicto |`,
    '| --- | --- | --- | --- | --- | --- |',
  )

  for (const node of report.nodes) {
    lines.push(
      `| \`${escapeCell(node.node)}\` | ${escapeCell(node.location)} | ` +
        `${probeCell(node.probes.cloudflare)} | ${probeCell(node.probes.server)} | ` +
        `${probeCell(node.probes.control)} | ${NODE_VERDICT_LABELS[node.verdict] ?? node.verdict} |`,
    )
  }

  const linkEntries = Object.entries(report.links ?? {}).filter(([, url]) => url)
  if (linkEntries.length > 0) {
    lines.push('', '### Informes de check-host.net', '')
    for (const [id, url] of linkEntries) {
      lines.push(`- ${id}: ${url}`)
    }
  }

  lines.push(
    '',
    '### Resultados crudos',
    '',
    '<details><summary>Respuestas de check-host.net por nodo y destino</summary>',
    '',
    '```json',
    JSON.stringify(report.rawResults, null, 2),
    '```',
    '',
    '</details>',
  )

  return lines.join('\n')
}
