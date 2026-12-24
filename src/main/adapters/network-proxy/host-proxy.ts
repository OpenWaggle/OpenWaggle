import { liveProcessEnvironment } from '../../env'
import {
  applyHostProxyEnvironmentTo,
  type HostProxy,
  redactProxyAddress,
} from '../../host-proxy-environment'
import { createLogger } from '../../logger'
import { describeError } from '../../utils/describe-error'

/**
 * The proxy this process sends through (ADR 0107), from Pi's `httpProxy` setting and the
 * environment's proxy variables, applied whenever either changes. With neither set nothing
 * loads: undici and the proxy dispatcher (host-proxy-dispatcher.ts) load behind `import()` only
 * once a proxy is set, and stay on the direct route if it is cleared later.
 */
type HostProxyListener = (proxy: HostProxy | null) => Promise<void> | void

const logger = createLogger('host-proxy')
const listeners = new Set<HostProxyListener>()
let setting: string | undefined
let active: HostProxy | null = null
let problem: string | null = null
/** The proxy the installed dispatcher routes through, as a comparable key; null for direct. */
let installedKey: string | null = null
let applying: Promise<void> = Promise.resolve()

/** The proxy requests go through now, or null when they go direct. */
export function activeHostProxy() {
  return active
}

/** Why the proxy address that is set cannot be used, naming it with credentials hidden. */
export function hostProxyProblem() {
  return problem
}

/** Calls `listener` after each change of the proxy in use; returns its removal. */
export function onHostProxyChange(listener: HostProxyListener) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function addressOf(proxy: HostProxy) {
  return redactProxyAddress(proxy.httpsProxy || proxy.httpProxy)
}

async function apply() {
  const resolved = applyHostProxyEnvironmentTo(setting, liveProcessEnvironment())
  if (resolved.problem !== problem && resolved.problem !== null) {
    logger.warn('The proxy address cannot be used, so requests go direct', {
      problem: resolved.problem,
    })
  }
  problem = resolved.problem
  const key = resolved.proxy === null ? null : JSON.stringify(resolved.proxy)
  if (key === installedKey) return
  installedKey = key
  active = resolved.proxy
  const { installHostProxyDispatcher } = await import('./host-proxy-dispatcher')
  await installHostProxyDispatcher(active)
  if (active === null) logger.info('Requests no longer go through a proxy')
  else logger.info('Requests go through a proxy', { proxy: addressOf(active), from: active.source })
  const proxy = active
  await Promise.all([...listeners].map(async (listener) => listener(proxy)))
}

/**
 * Applies the current setting and environment, after any change before it. Call it once the
 * login-shell environment is in place, and again whenever it is refreshed.
 */
export function refreshHostProxy() {
  applying = applying.then(apply).catch((error: unknown) => {
    logger.error('Could not apply the proxy', { error: describeError(error) })
  })
  return applying
}

/** Applies Pi's `httpProxy` setting as it is now; `undefined` when it is not set. */
export function setHostProxySetting(value: string | undefined) {
  setting = value
  return refreshHostProxy()
}
