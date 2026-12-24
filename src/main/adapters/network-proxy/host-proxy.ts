import type { HostProxy } from '../../host-proxy-environment'
import { createLogger } from '../../logger'
import { installHostProxyDispatcher } from './host-proxy-dispatcher'
import {
  applyHostProxyEnvironmentTo,
  INVALID_ADDRESS_SHOWN,
  redactProxyAddress,
} from './host-proxy-resolve'
import { applyShellSessionProxy } from './shell-session-proxy'
import type { ShellProxyShape } from '../../ports/desktop-shell/shell-proxy'

/**
 * The proxy this process sends through (ADR 0107), from Pi's `httpProxy` setting and the
 * environment's proxy variables, applied whenever either changes. The main bundle loads this
 * module only once a proxy is set (network-proxy-module.ts); cleared later, requests go direct.
 */

const logger = createLogger('host-proxy')
let active: HostProxy | null = null
let problem: string | null = null
/** The proxy the installed dispatcher routes through, as a comparable key; null for direct. */
let installedKey: string | null = null
/**
 * The key the desktop shell's sessions last got; undefined until they get one. A proxy applied
 * before the desktop app handed its sessions over (a Settings save) still reaches them later.
 */
let shellKey: string | null | undefined
/** The setting the proxy in use was applied from, put back when a later one fails to apply. */
let appliedSetting: string | undefined
let applying: Promise<unknown> = Promise.resolve()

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

async function install(
  proxy: HostProxy | null,
  shell: ShellProxyShape | null,
  dispatcher: boolean,
) {
  if (dispatcher) await installHostProxyDispatcher(proxy)
  if (shell !== null) await applyShellSessionProxy(shell, proxy)
}

/** Records `proxy` as the one requests go through, and logs the change. */
function recordInstalled(key: string | null, proxy: HostProxy | null) {
  installedKey = key
  active = proxy
  const shown = proxy === null ? null : { proxy: shownProxyAddress(proxy), from: proxy.source }
  logger.info(
    shown === null ? 'Requests no longer go through a proxy' : 'Requests go through a proxy',
    shown ?? undefined,
  )
}

/**
 * Applies the proxy of `setting`, or keeps the last one applied and says why not: the environment
 * and the dispatcher go back to it, and the failure becomes the problem Settings shows. Nothing is
 * recorded as applied until it is, so the next call tries again. Resolves to the failure, or null.
 */
async function apply(
  setting: string | undefined,
  environment: Record<string, string | undefined>,
  shell: ShellProxyShape | null,
) {
  const resolved = applyHostProxyEnvironmentTo(setting, environment)
  if (resolved.problem !== problem && resolved.problem !== null) {
    logger.warn('The proxy address cannot be used, so requests go direct', {
      problem: resolved.problem,
    })
  }
  const key = resolved.proxy === null ? null : JSON.stringify(resolved.proxy)
  const dispatcherStale = key !== installedKey
  const shellStale = shell !== null && shellKey !== key
  if (dispatcherStale || shellStale) {
    try {
      await install(resolved.proxy, shellStale ? shell : null, dispatcherStale)
    } catch (error) {
      applyHostProxyEnvironmentTo(appliedSetting, environment)
      await install(active, shell, true).catch(() => undefined)
      shellKey = undefined
      const shown = resolved.proxy === null ? '' : ` ${shownProxyAddress(resolved.proxy)}`
      const reason = error instanceof Error ? error.message : String(error)
      problem = `The proxy${shown} could not be applied: ${reason}`
      logger.error('Could not apply the proxy', { problem })
      return problem
    }
    if (shell !== null) shellKey = key
  }
  if (dispatcherStale) recordInstalled(key, resolved.proxy)
  appliedSetting = setting
  problem = resolved.problem
  return null
}

/**
 * Applies `setting` and the user's variables in `environment`, after any change before it, and
 * points the desktop shell's sessions at the result through `shell`.
 */
export function applyHostProxy(
  setting: string | undefined,
  environment: Record<string, string | undefined>,
  shell: ShellProxyShape | null,
) {
  const applied = applying.then(() => apply(setting, environment, shell))
  applying = applied.catch(() => undefined)
  return applied
}
