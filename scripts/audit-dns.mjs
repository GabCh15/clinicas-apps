#!/usr/bin/env node
/**
 * Audits that every clinic host still obeys docs/dns-cloudflare.md.
 *
 * Run it by hand with `npm run audit:dns`, or let the scheduled workflow do it.
 * It never mutates anything: it only reads DNS over DoH and asks each host for
 * its own page.
 *
 * The rule: every audited host is a DNS-only CNAME to its Pages project, so it
 * resolves to the Pages edge and answers with the status its page really has.
 * A host on the zone's own anycast pair is proxied, and a proxied clinic host
 * breaks on every network that cannot reach that pair (2026-11-07 incident).
 *
 * Exit codes: 0 everything obeys the rule, 1 at least one host does not,
 * 2 the audit itself could not finish (DoH unreachable, for example).
 */

import { AUDITED_HOSTS, PROXIED_EXCEPTIONS, classify, fqdn } from './dns-expectations.mjs'

const DOH = 'https://dns.google/resolve'

async function resolveIps(name) {
  const res = await fetch(`${DOH}?name=${encodeURIComponent(name)}&type=A`, {
    headers: { accept: 'application/dns-json' },
  })
  if (!res.ok) throw new Error(`DoH ${name}: HTTP ${res.status}`)
  const body = await res.json()
  if (body.Status !== 0) return []
  return (body.Answer ?? []).filter((a) => a.type === 1).map((a) => a.data)
}

async function httpStatus(url) {
  try {
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(20000) })
    return String(res.status)
  } catch (error) {
    return `error: ${error instanceof Error ? error.message : String(error)}`
  }
}

async function checkHost({ host, project, expect }) {
  const name = fqdn(host)
  const [hostIps, projectIps] = await Promise.all([
    resolveIps(name),
    resolveIps(`${project}.pages.dev`),
  ])
  const verdict = classify({ hostIps, projectIps })
  const status = await httpStatus(`https://${name}/`)
  const statusOk = status === expect
  const detail = verdict.ok
    ? statusOk
      ? ''
      : `responde ${status} y se esperaba ${expect}`
    : `${verdict.reason} (responde ${status}, se esperaba ${expect})`
  return { name, project, status, expect, ok: verdict.ok && statusOk, detail }
}

/** The allowed exceptions: printed as notes, never counted as a failure. */
function printExceptions() {
  if (PROXIED_EXCEPTIONS.length === 0) return
  const width = Math.max(...PROXIED_EXCEPTIONS.map((e) => fqdn(e.host).length))
  console.log(
    `\n${PROXIED_EXCEPTIONS.length} hosts quedan proxied a propósito (excepciones de la regla):`,
  )
  for (const { host, reason } of PROXIED_EXCEPTIONS) {
    console.log(`  ${fqdn(host).padEnd(width)}  ${reason}`)
  }
}

async function main() {
  const results = []
  for (const target of AUDITED_HOSTS) results.push(await checkHost(target))

  const width = Math.max(...results.map((r) => r.name.length))
  for (const r of results) {
    const mark = r.ok ? 'ok  ' : 'FALLA'
    console.log(`${mark} ${r.name.padEnd(width)}  ${r.status.padEnd(5)} ${r.detail}`)
  }

  printExceptions()

  const failed = results.filter((r) => !r.ok)
  if (failed.length > 0) {
    console.error(
      `\n${failed.length} de ${results.length} hosts incumplen docs/dns-cloudflare.md. ` +
        'Cada clínica debe ser un CNAME DNS-only a su proyecto de Pages: quita el proxy ' +
        'en Cloudflare y deja el CNAME apuntando al proyecto.',
    )
    process.exit(1)
  }
  console.log(`\n${results.length} hosts correctos: todos resuelven al borde de su proyecto.`)
}

main().catch((error) => {
  console.error(`auditoría DNS interrumpida: ${error instanceof Error ? error.message : error}`)
  process.exit(2)
})
