import { app, type AuthInfo, type ProxyConfig, session } from 'electron'
import type { HostProxy } from '../../host-proxy-environment'

/**
 * Chromium's side of the Host's proxy (ADR 0107), for what the desktop app sends through Electron
 * rather than `fetch`: electron-updater's downloads, which use a session of their own, and the
 * default session. Chromium takes no credentials in its proxy rules, so a proxy's user name and
 * password answer its sign-in request instead. With no proxy the sessions follow the system's
 * proxy settings again, as they do before any proxy is set.
 */

/** electron-updater's partition (`NET_SESSION_NAME` in its `electronHttpExecutor.js`). */
const UPDATER_PARTITION = 'electron-updater'
const DEFAULT_PORTS: Readonly<Record<string, number>> = { 'http:': 80, 'https:': 443 }

let current: HostProxy | null = null
let answeringSignIn = false

/**
 * Chromium's form of `NO_PROXY`: a host name covers itself and every subdomain, as curl's does,
 * and an IP address only itself, an IPv6 one in brackets.
 */
function bypassRules(noProxy: string) {
  return noProxy
    .split(',')
    .map((entry) => entry.trim().replace(/^\*?\./u, ''))
    .filter((entry) => entry !== '')
    .flatMap((entry) => {
      if (entry === '*' || /^[\d.]+$/u.test(entry)) return [entry]
      return entry.includes(':') ? [`[${entry}]`] : [entry, `*.${entry}`]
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

/** The user name and password of the proxy that asks, when its address carries them. */
export function proxySignIn(authInfo: Pick<AuthInfo, 'isProxy' | 'host' | 'port'>) {
  if (!authInfo.isProxy || current === null) return null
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

function answerSignIn() {
  if (answeringSignIn) return
  answeringSignIn = true
  app.on('login', (event, _webContents, _details, authInfo, callback) => {
    const signIn = proxySignIn(authInfo)
    if (signIn === null) return
    event.preventDefault()
    callback(signIn.username, signIn.password)
  })
}

/** Points the default and updater sessions at `proxy`, or back at the system's settings. */
export async function applyElectronSessionProxy(proxy: HostProxy | null) {
  current = proxy
  if (proxy !== null) answerSignIn()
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
