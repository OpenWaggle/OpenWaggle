import type { App, AuthInfo, ProxyConfig, Session } from 'electron'
import type { HostProxy } from '../../host-proxy-environment'

/**
 * Chromium's side of the Host's proxy (ADR 0107), for what the desktop app sends through Electron
 * rather than `fetch`: electron-updater's downloads, which use a session of their own, and the
 * default session. Chromium takes no credentials in its proxy rules, so a proxy's user name and
 * password answer its sign-in request instead. With no proxy the sessions follow the system's
 * proxy settings again, as they do before any proxy is set.
 *
 * It is in the network proxy module, which a process without Electron (the standalone Session
 * Host) loads too, so it imports nothing of Electron's: the desktop app hands its `app` and
 * `session` over.
 */

/** The desktop app's Electron `app` and `session`, as `applyPiNetworkProxy` is handed them. */
export interface ElectronSessions {
  readonly app: Pick<App, 'on'>
  readonly session: {
    readonly defaultSession: Pick<Session, 'setProxy'>
    readonly fromPartition: (
      partition: string,
      options: { cache: boolean },
    ) => Pick<Session, 'setProxy'>
  }
}

/** electron-updater's partition (`NET_SESSION_NAME` in its `electronHttpExecutor.js`). */
const UPDATER_PARTITION = 'electron-updater'
const DEFAULT_PORTS: Readonly<Record<string, number>> = { 'http:': 80, 'https:': 443 }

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
  return noProxy
    .split(/[,\s]+/u)
    .map((entry) => entry.replace(/^\*?\./u, ''))
    .filter((entry) => entry !== '')
    .flatMap((entry) => {
      if (entry === '*' || entry.includes('/') || entry.startsWith('[')) return [entry]
      if (entry.split(':').length > HOST_PORT_PARTS) return [`[${entry}]`]
      return /^[\d.]+(?::\d+)?$/u.test(entry) ? [entry] : [entry, `*.${entry}`]
    })
    .join(',')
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
export function proxySignIn(
  authInfo: Pick<AuthInfo, 'isProxy' | 'host' | 'port'>,
  asker: 'app' | 'updater',
) {
  if (!authInfo.isProxy || current === null) return null
  const attempt = `${asker} ${authInfo.host}:${String(authInfo.port)}`
  if (answered.has(attempt)) return null
  answered.add(attempt)
  for (const address of [current.httpsProxy, current.httpProxy]) {
    if (address === '') continue
    const url = new URL(address)
    const port = Number(url.port) || DEFAULT_PORTS[url.protocol]
    if (url.username === '' || url.hostname !== authInfo.host || port !== authInfo.port) continue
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

function answerSignIn(app: ElectronSessions['app']) {
  if (answeringSignIn) return
  answeringSignIn = true
  app.on('login', (event, _webContents, _details, authInfo, callback) => {
    // A website's sign-in is Chromium's to handle; a proxy's is answered or turned down here.
    if (!authInfo.isProxy) return
    event.preventDefault()
    const signIn = proxySignIn(authInfo, 'app')
    if (signIn === null) callback()
    else callback(signIn.username, signIn.password)
  })
}

/** Points the default and updater sessions at `proxy`, or back at the system's settings. */
export async function applyElectronSessionProxy(
  { app, session }: ElectronSessions,
  proxy: HostProxy | null,
) {
  current = proxy
  answered.clear()
  if (proxy !== null) answerSignIn(app)
  const config: ProxyConfig =
    proxy === null
      ? { mode: 'system' }
      : {
          mode: 'fixed_servers',
          proxyRules: proxyRules(proxy),
          proxyBypassRules: bypassRules(proxy.noProxy),
        }
  await Promise.all(
    [session.defaultSession, session.fromPartition(UPDATER_PARTITION, { cache: false })].map(
      (target) => target.setProxy(config),
    ),
  )
}
