/**
 * What the clinic hostnames are supposed to resolve to.
 *
 * The rule this file enforces is documented in docs/dns-cloudflare.md: every
 * clinic host is a DNS-only CNAME to its Pages project, so visitors connect
 * straight to the Pages edge. A host that resolves to the zone's own anycast
 * pair is proxied, and a proxied clinic host breaks for every network that
 * cannot reach that pair, which is how the 2026-11-07 incident happened.
 */

export const ZONE = 'publiparadentistas.com'

/** Hosts that must reach their Pages project directly. */
export const AUDITED_HOSTS = [
  { host: 'goi', project: 'clinica-goi', expect: '200' },
  { host: 'sanchez-arranz', project: 'clinica-sanchez-arranz', expect: '200' },
  { host: 'dentalara', project: 'clinica-dentalara', expect: '200' },
  { host: 'doctor-touron', project: 'clinica-doctor-touron', expect: '200' },
  { host: 'fades', project: 'clinica-fades', expect: '200' },
  { host: 'barbara-lizaur', project: 'clinica-barbara-lizaur', expect: '200' },
  { host: 'trinidad-fonolla', project: 'clinica-trinidad-fonolla', expect: '200' },
  { host: 'kp-dental', project: 'clinica-kp-dental', expect: '200' },
  { host: 'panel', project: 'panel-publiparadentistas', expect: '302' },
  { host: 'www', project: 'laurachvs', expect: '200' },
]

/**
 * Hosts that must keep the Cloudflare proxy, with the measured reason. These
 * are the only allowed exceptions; anything else is a violation of the rule.
 */
export const PROXIED_EXCEPTIONS = [
  {
    host: ZONE,
    reason:
      'the zone root cannot be a DNS-only CNAME, and an A record to Pages edge IPs is refused with error 1000 (DNS points to prohibited IP)',
  },
  {
    host: 'cpanel',
    reason: 'cPanel presents a certificate for another name, so removing the proxy breaks HTTPS',
  },
  {
    host: 'cpcalendars',
    reason: 'cPanel presents a certificate for another name, so removing the proxy breaks HTTPS',
  },
  {
    host: 'cpcontacts',
    reason: 'cPanel presents a certificate for another name, so removing the proxy breaks HTTPS',
  },
  {
    host: 'webdisk',
    reason: 'cPanel presents a certificate for another name, so removing the proxy breaks HTTPS',
  },
  {
    host: 'webmail',
    reason: 'cPanel presents a certificate for another name, so removing the proxy breaks HTTPS',
  },
  {
    host: 'whm',
    reason: 'cPanel presents a certificate for another name, so removing the proxy breaks HTTPS',
  },
]

export const fqdn = (host) => (host === ZONE ? ZONE : `${host}.${ZONE}`)

/**
 * Decide whether a host obeys the rule. Pure, so it can be tested without a
 * network: the audit only supplies what DNS answered for the host and for its
 * Pages project.
 *
 * @param {{ hostIps: string[]|null, projectIps: string[]|null }} answers
 * @returns {{ ok: boolean, reason: string }}
 */
export function classify({ hostIps, projectIps }) {
  if (!hostIps || hostIps.length === 0) {
    return { ok: false, reason: 'no resuelve' }
  }
  if (!projectIps || projectIps.length === 0) {
    return { ok: false, reason: 'el proyecto de Pages no resuelve' }
  }
  const host = [...hostIps].sort()
  const project = [...projectIps].sort()
  if (host.join() === project.join()) {
    return { ok: true, reason: 'resuelve al mismo borde que su proyecto de Pages' }
  }
  const shared = host.filter((ip) => project.includes(ip))
  if (shared.length === 0) {
    return {
      ok: false,
      reason: `resuelve a ${host.join(', ')} y no al borde de su proyecto (${project.join(', ')}): probablemente sigue proxied`,
    }
  }
  return {
    ok: false,
    reason: `resuelve a un borde distinto del de su proyecto (${host.join(', ')} vs ${project.join(', ')}): el proyecto cambió de IPs, actualizá el registro`,
  }
}
