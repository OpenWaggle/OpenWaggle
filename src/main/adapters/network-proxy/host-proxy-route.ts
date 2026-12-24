import type { HostProxy } from '../../host-proxy-environment'

/**
 * Whether undici's `EnvHttpProxyAgent` sends a request through the Host's proxy or direct, for a
 * caller that decides before it sends: a copy of its `NO_PROXY` matching (`#shouldProxy` and
 * `#parseNoProxy` in undici 8's `lib/dispatcher/env-http-proxy-agent.js`), which it keeps private.
 */

const DEFAULT_PORTS: Readonly<Record<string, number>> = { 'http:': 80, 'https:': 443 }
const BRACKETED = /^\[(.+)\]$/u
const DECIMAL = 10
/** A `host:port` entry has one colon; an IPv6 address has more. */
const HOST_PORT_COLONS = 1

interface NoProxyEntry {
  readonly hostname: string
  readonly port: number
  /** `*.example.com`: subdomains only, never the apex. */
  readonly wildcard: boolean
}

function noProxyEntry(entry: string) {
  const ipv6WithPort = /^\[(?<host>.+)\]:(?<port>\d+)$/u.exec(entry)
  const unbracketed = entry.replace(BRACKETED, '$1')
  const hostWithPort =
    (unbracketed.match(/:/gu) ?? []).length === HOST_PORT_COLONS
      ? /^(?<host>.+):(?<port>\d+)$/u.exec(unbracketed)
      : null
  const parsed = (ipv6WithPort ?? hostWithPort)?.groups
  const hostname = parsed?.host ?? unbracketed
  const parsedEntry: NoProxyEntry = {
    hostname: hostname
      .replace(/^\*?\./u, '')
      .replace(/^(.+)\.$/u, '$1')
      .toLowerCase(),
    port: parsed?.port === undefined ? 0 : Number.parseInt(parsed.port, DECIMAL),
    wildcard: entry.startsWith('*'),
  }
  return parsedEntry
}

function bypasses(entry: NoProxyEntry, hostname: string, port: number) {
  if (entry.port !== 0 && entry.port !== port) return false
  if (entry.hostname === '*') return true
  return (!entry.wildcard && hostname === entry.hostname) || hostname.endsWith(`.${entry.hostname}`)
}

/** Whether a request to `url` goes through `proxy`, as undici's `EnvHttpProxyAgent` decides. */
export function proxyAppliesTo(proxy: HostProxy, url: URL) {
  if ((url.protocol === 'https:' ? proxy.httpsProxy : proxy.httpProxy) === '') return false
  const named = url.hostname.replace(BRACKETED, '$1').toLowerCase()
  const hostname = named.length > 1 && named.endsWith('.') ? named.slice(0, -1) : named
  const port = Number.parseInt(url.port, DECIMAL) || DEFAULT_PORTS[url.protocol] || 0
  const entries = proxy.noProxy
    .split(/[,\s]/u)
    .filter((entry) => entry !== '')
    .map(noProxyEntry)
  return !entries.some((entry) => bypasses(entry, hostname, port))
}
