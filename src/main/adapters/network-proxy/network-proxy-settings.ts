import type { NetworkProxyState } from '@shared/types/network-proxy'
import { type Environment, userProxyVariables } from '../../host-proxy-environment'
import {
  piSettingsFile,
  piSettingsObject,
  readPiHttpProxySetting,
  readPiSettingsContent,
  writePiSettingsContent,
} from '../pi/pi-http-proxy-setting'
import { activeHostProxy, hostProxyProblem, shownProxyAddress } from './host-proxy'
import {
  INVALID_ADDRESS_SHOWN,
  normalizeProxyAddress,
  proxyAddressProblem,
  redactProxyAddress,
  resolveHostProxy,
} from './host-proxy-resolve'

/**
 * Settings > Connections > Network proxy in the desktop app (ADR 0107): what it shows, every address
 * with its user name and password hidden, and Pi's `httpProxy` setting it writes.
 */

const HTTP_PROXY_KEY = 'httpProxy'
const JSON_INDENT = 2
/** Long enough for Pi to write a settings file it has just truncated. */
const EMPTY_READ_PAUSE_MS = 100

/** What Settings shows of the proxy, for this process's `environment`. */
export async function readNetworkProxyState(environment: Environment) {
  const saved = await readPiHttpProxySetting()
  const fromEnvironment = resolveHostProxy(undefined, userProxyVariables(environment))
  const active = activeHostProxy()
  const state: NetworkProxyState = {
    saved: saved === undefined ? null : (redactProxyAddress(saved) ?? INVALID_ADDRESS_SHOWN),
    environment: fromEnvironment.proxy === null ? null : shownProxyAddress(fromEnvironment.proxy),
    active: active === null ? null : { address: shownProxyAddress(active), source: active.source },
    problem: hostProxyProblem() ?? fromEnvironment.problem,
  }
  return state
}

/**
 * Pi's settings content. Pi writes the file in place, truncating it first, so a read that lands
 * between sees an existing file empty: such a read is made once more after a pause, or the save
 * would keep `httpProxy` alone and drop every other Pi setting.
 */
async function settledPiSettingsContent(file: string) {
  const content = await readPiSettingsContent(file)
  if (content?.trim() !== '') return content
  await new Promise((resolve) => setTimeout(resolve, EMPTY_READ_PAUSE_MS))
  return readPiSettingsContent(file)
}

/**
 * Sets Pi's `httpProxy` to `address`, or removes it for null, keeping every other key. The file is
 * replaced whole, so Pi never reads half of it; a file that is not a JSON object is left alone.
 */
async function writePiHttpProxySetting(address: string | null) {
  const file = piSettingsFile()
  const settings = piSettingsObject(await settledPiSettingsContent(file))
  if (settings === null) throw new Error(`${file} is not a JSON object, so it was left as it is.`)
  const rest = Object.fromEntries(
    Object.entries(settings).filter(([key]) => key !== HTTP_PROXY_KEY),
  )
  const next = address === null ? rest : { ...rest, [HTTP_PROXY_KEY]: address }
  const credentials = address !== null && /^[^/]*\/\/[^/]*@/u.test(address)
  writePiSettingsContent(file, `${JSON.stringify(next, null, JSON_INDENT)}\n`, credentials)
}

/** A save: refused with an error, or the setting to apply (undefined once removed). */
type NetworkProxyWrite =
  | { readonly ok: false; readonly error: string }
  | { readonly ok: true; readonly setting: string | undefined }

function refused(error: string) {
  const result: NetworkProxyWrite = { ok: false, error }
  return result
}

/**
 * Saves `address` as Pi's `httpProxy`, or removes the setting for an empty one, and returns the
 * setting to apply. An address that cannot be a proxy is refused with an error that names it,
 * credentials hidden.
 */
export async function writeNetworkProxySetting(address: string) {
  const normalized = normalizeProxyAddress(address)
  const problem = normalized === '' ? null : proxyAddressProblem(normalized)
  if (problem !== null) return refused(problem)
  try {
    await writePiHttpProxySetting(normalized === '' ? null : normalized)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    return refused(`The proxy was not saved: ${detail}`)
  }
  const written: NetworkProxyWrite = {
    ok: true,
    setting: normalized === '' ? undefined : normalized,
  }
  return written
}
