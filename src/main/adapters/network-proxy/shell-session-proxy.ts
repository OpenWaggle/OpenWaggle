import type { HostProxy } from '../../host-proxy-environment'
import type { ShellProxyShape, ShellSignInRequest } from '../../ports/desktop-shell/shell-proxy'

/**
 * The desktop shell's side of the Host's proxy (ADR 0107), for what the desktop app sends through
 * its shell rather than `fetch`: electron-updater's downloads and the default session. This module
 * decides what the shell's sessions are given, as data: Chromium's proxy rules, which take no
 * credentials, and the user name and password a proxy's sign-in request is answered with. The
 * shell applies them through its ShellProxy port (`ports/desktop-shell/shell-proxy.ts`), whose
 * binding the desktop composition hands in, so the standalone Session Host loads this module and
 * never reaches Electron.
 */

const DEFAULT_PORTS: Readonly<Record<string, number>> = { 'http:': 80, 'https:': 443 }
/** A host compared without the brackets a URL keeps around an IPv6 literal. */
const bareHost = (host: string) => host.replace(/^\[(.*)\]$/u, '$1').toLowerCase()

let current: HostProxy | null = null
/** A host name or IPv4 address with a port has one colon; an IPv6 address has more. */
const HOST_PORT_PARTS = 2
/** Who asked for the proxy's sign-in at which host and port since the proxy was applied. */
const answered = new Set<string>()
let answeringSignIn = false

/**
 * Chromium's form of `NO_PROXY`: a host name, with or without a port, covers itself and every
 * subdomain, as curl's does; an IP address only itself, an IPv6 one in brackets; a CIDR range
 * (`10.0.0.0/8`) and a bracketed IPv6 address with a port as written.
 */
function bypassRules(noProxy: string) {
  return (
    noProxy
      .split(/[,\s]+/u)
      .map((entry) => entry.replace(/^\*?\./u, ''))
      // A ; would end Chromium's bypass list and start another rule.
      .filter((entry) => entry !== '' && !entry.includes(';'))
      .flatMap((entry) => {
        if (entry === '*' || entry.includes('/') || entry.startsWith('[')) return [entry]
        if (entry.split(':').length > HOST_PORT_PARTS) return [`[${entry}]`]
        return /^[\d.]+(?::\d+)?$/u.test(entry) ? [entry] : [entry, `*.${entry}`]
      })
      .join(',')
  )
}

function proxyServer(address: string) {
  const url = new URL(address)
  return `${url.protocol}//${url.host}`
}

function proxyRules(proxy: HostProxy) {
  return [
    proxy.httpProxy === '' ? null : `http=${proxyServer(proxy.httpProxy)}`,
    proxy.httpsProxy === '' ? null : `https=${proxyServer(proxy.httpsProxy)}`,
  ]
    .filter((rule) => rule !== null)
    .join(';')
}

/**
 * The user name and password of the proxy that asks, when its address carries them: once for each
 * of `asker` (the app's sessions, or electron-updater's) and host and port, until a proxy is
 * applied again. A wrong saved password is not sent again and again, which could lock a corporate
 * account; Chromium keeps the credentials a session's proxy accepted.
 */
export function proxySignIn(request: ShellSignInRequest, asker: 'app' | 'updater') {
  if (!request.isProxy || current === null) return null
  const attempt = `${asker} ${request.host}:${String(request.port)}`
  if (answered.has(attempt)) return null
  answered.add(attempt)
  for (const address of [current.httpsProxy, current.httpProxy]) {
    if (address === '') continue
    const url = new URL(address)
    const port = Number(url.port) || DEFAULT_PORTS[url.protocol]
    const sameHost = bareHost(url.hostname) === bareHost(request.host)
    if (url.username === '' || !sameHost || port !== request.port) continue
    try {
      return {
        username: decodeURIComponent(url.username),
        password: decodeURIComponent(url.password),
      }
    } catch {
      // The Host refuses such an address; a sign-in request must never throw in the main process.
      return null
    }
  }
  return null
}

/** Points the shell's sessions at `proxy`, or back at the system's settings. */
export async function applyShellSessionProxy(sessions: ShellProxyShape, proxy: HostProxy | null) {
  current = proxy
  answered.clear()
  if (proxy !== null && !answeringSignIn) {
    answeringSignIn = true
    sessions.answerProxySignIn((request) => proxySignIn(request, 'app'))
  }
  await sessions.setProxy(
    proxy === null
      ? { mode: 'system' }
      : {
          mode: 'fixed_servers',
          proxyRules: proxyRules(proxy),
          proxyBypassRules: bypassRules(proxy.noProxy),
        },
  )
}
