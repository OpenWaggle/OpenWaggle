import type { HostProxy } from '../../host-proxy-environment'
import { createLogger } from '../../logger'
import { installHostProxyDispatcher } from './host-proxy-dispatcher'
import {
  applyHostProxyEnvironmentTo,
  INVALID_ADDRESS_SHOWN,
  redactProxyAddress,
} from './host-proxy-resolve'

/**
 * The proxy this process sends through (ADR 0107), from Pi's `httpProxy` setting and the
 * environment's proxy variables, applied whenever either changes. The main bundle loads this
 * module only once a proxy is set (network-proxy-module.ts); cleared later, requests go direct.
 */

/** Points the desktop app's Electron sessions at a proxy (`applyElectronSessionProxy`). */
export type ApplyElectronProxy = (proxy: HostProxy | null) => Promise<void>

const logger = createLogger('host-proxy')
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

/** A proxy's address as logs and Settings show it, credentials hidden. */
export function shownProxyAddress(proxy: HostProxy) {
  return redactProxyAddress(proxy.httpsProxy || proxy.httpProxy) ?? INVALID_ADDRESS_SHOWN
}

async function apply(
  setting: string | undefined,
  environment: Record<string, string | undefined>,
  electron: ApplyElectronProxy | null,
) {
  const resolved = applyHostProxyEnvironmentTo(setting, environment)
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
  await installHostProxyDispatcher(active)
  const shown = active === null ? null : { proxy: shownProxyAddress(active), from: active.source }
  logger.info(
    shown === null ? 'Requests no longer go through a proxy' : 'Requests go through a proxy',
    shown ?? undefined,
  )
  if (electron !== null) await electron(active)
}

/**
 * Applies `setting` and the user's variables in `environment`, after any change before it, and
 * points the desktop app's Electron sessions at the result through `electron`.
 */
export function applyHostProxy(
  setting: string | undefined,
  environment: Record<string, string | undefined>,
  electron: ApplyElectronProxy | null,
) {
  const applied = applying.then(() => apply(setting, environment, electron))
  applying = applied.catch(() => undefined)
  return applied
}
