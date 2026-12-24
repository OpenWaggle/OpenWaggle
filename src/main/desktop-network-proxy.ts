import type { NetworkProxySaveResult, NetworkProxyState } from '@shared/types/network-proxy'
import {
  activeHostProxy,
  hostProxyProblem,
  onHostProxyChange,
  setHostProxySetting,
} from './adapters/network-proxy/host-proxy'
import {
  readPiHttpProxySetting,
  writePiHttpProxySetting,
} from './adapters/pi/pi-http-proxy-setting'
import { liveProcessEnvironment } from './env'
import {
  normalizeProxyAddress,
  proxyAddressProblem,
  redactProxyAddress,
  resolveHostProxy,
  withUserProxyEnvironment,
} from './host-proxy-environment'
import { describeErrorForPerson, userFacingErrorDetail } from './utils/describe-error'

/**
 * The desktop app's side of the Host's proxy (ADR 0107): it reads Pi's `httpProxy` itself, since
 * its updater, its voice model download and its crash reports leave from this process, and points
 * Electron's sessions at the same proxy. Settings > Connections > Network proxy reads and writes
 * the setting here; the Session Host follows the file on its own.
 */

let followingInElectron = false

function followInElectron() {
  if (followingInElectron) return
  followingInElectron = true
  onHostProxyChange(async (proxy) => {
    const { applyElectronSessionProxy } = await import('./adapters/electron/electron-session-proxy')
    await applyElectronSessionProxy(proxy)
  })
}

/** Applies Pi's `httpProxy` and the environment's proxy here; call it once the shell env is in. */
export async function applyDesktopNetworkProxy() {
  followInElectron()
  await setHostProxySetting(await readPiHttpProxySetting())
}

/** What Settings shows: every address with its user name and password hidden. */
export async function readNetworkProxyState() {
  const saved = await readPiHttpProxySetting()
  const environment = resolveHostProxy(
    undefined,
    withUserProxyEnvironment(liveProcessEnvironment()),
  )
  const active = activeHostProxy()
  const state: NetworkProxyState = {
    saved: saved === undefined ? null : redactProxyAddress(saved),
    environment:
      environment.proxy === null
        ? null
        : redactProxyAddress(environment.proxy.httpsProxy || environment.proxy.httpProxy),
    active:
      active === null
        ? null
        : {
            address: redactProxyAddress(active.httpsProxy || active.httpProxy),
            source: active.source,
          },
    problem: hostProxyProblem() ?? environment.problem,
  }
  return state
}

/**
 * Saves `address` as Pi's `httpProxy` and applies it, or removes the setting for an empty one. An
 * address that cannot be a proxy is refused with an error that names it, credentials hidden.
 */
export async function saveNetworkProxy(address: string) {
  const normalized = normalizeProxyAddress(address)
  const problem = normalized === '' ? null : proxyAddressProblem(normalized)
  if (problem !== null) {
    const refused: NetworkProxySaveResult = { ok: false, error: problem }
    return refused
  }
  try {
    await writePiHttpProxySetting(normalized === '' ? null : normalized)
  } catch (error) {
    const failed: NetworkProxySaveResult = {
      ok: false,
      error: `The proxy was not saved: ${userFacingErrorDetail(describeErrorForPerson(error))}`,
    }
    return failed
  }
  followInElectron()
  await setHostProxySetting(normalized === '' ? undefined : normalized)
  const saved: NetworkProxySaveResult = { ok: true, state: await readNetworkProxyState() }
  return saved
}
