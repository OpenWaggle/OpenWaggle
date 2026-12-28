import type { NetworkProxySaveResult } from '@shared/types/network-proxy'
import { isObjectValue } from '@shared/utils/object-shape'
import { liveProcessEnvironment } from '../../env'
import {
  PROXY_VARIABLES,
  proxyIsSet,
  recordProxyEnvironment,
  userProxyVariables,
} from '../../host-proxy-environment'
import { createLogger } from '../../logger'
import { platformPath } from '../../platform/platform-services'
import { describeError } from '../../utils/describe-error'
import { lazyModule } from '../../utils/lazy-module'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../utils/main-lazy-module-file'
import {
  piSettingsFile,
  piSettingsObject,
  readPiHttpProxySetting,
  readPiSettingsContent,
  writePiSettingsContent,
} from '../pi/pi-http-proxy-setting'
import { loadUndici } from '../undici/undici'
import type { ShellProxyShape } from '../../ports/desktop-shell/shell-proxy'
import type * as NetworkProxyApiModule from './network-proxy-api'
import { NETWORK_PROXY_MODULE_FILE_NAME } from '../../utils/main-lazy-module-file-names'
import { type NetworkProxyPeers } from './network-proxy-module-file'

/**
 * The Host's proxy as every process's startup holds it (ADR 0107): whether one is set, and the
 * network proxy module (network-proxy-module-file.ts) that applies it, loaded only once a proxy is
 * set in Pi's `httpProxy` setting or the environment, or Settings shows it. With no proxy, no
 * process loads it, and `fetch` keeps Node's own dispatcher.
 */

declare const __OW_MAIN_LAZY_MODULES__: boolean | undefined

/** What the main bundle calls of the network proxy module (network-proxy-api.ts). */
type NetworkProxyApi = typeof NetworkProxyApiModule

/** What the emitted file exports (network-proxy-module-entry.ts). */
interface NetworkProxyModule {
  readonly loadNetworkProxy: (peers: NetworkProxyPeers) => Promise<NetworkProxyApi>
}

/** The main bundle's own modules the emitted file imports, handed over member by member. */
const NETWORK_PROXY_PEERS: NetworkProxyPeers = {
  'src/main/adapters/pi/pi-http-proxy-setting.ts': {
    piSettingsFile,
    piSettingsObject,
    readPiHttpProxySetting,
    readPiSettingsContent,
    writePiSettingsContent,
  },
  'src/main/adapters/undici/undici.ts': { loadUndici },
  'src/main/host-proxy-environment.ts': {
    PROXY_VARIABLES,
    recordProxyEnvironment,
    userProxyVariables,
  },
  'src/main/logger.ts': { createLogger },
}

function isNetworkProxyModule(value: unknown): value is NetworkProxyModule {
  return (
    isObjectValue(value) &&
    'loadNetworkProxy' in value &&
    typeof value.loadNetworkProxy === 'function'
  )
}

/**
 * Loads the emitted network proxy module from beside the main bundle, writing its compile cache
 * entry after the load (main-lazy-module-file.ts), and hands it the peers.
 */
export async function loadNetworkProxyModule(
  file: string = platformPath().join(__dirname, NETWORK_PROXY_MODULE_FILE_NAME),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
) {
  const loaded = requireMainLazyModuleFile(
    file,
    { name: 'network proxy module', is: isNetworkProxyModule },
    runtime,
  )
  return loaded.loadNetworkProxy(NETWORK_PROXY_PEERS)
}

const logger = createLogger('host-proxy')
let loaded: NetworkProxyApi | null = null
let setting: string | undefined
let shellSessions: ShellProxyShape | null = null
let appliedBeforeRuns: Promise<unknown> = Promise.resolve()

/**
 * Holds {@link hostProxyApplied} until `applying` settles too: the Session Host's first apply once
 * its login-shell environment is in, which may hold the proxy variables, and the first apply of
 * Pi's saved `httpProxy`. A failed apply is logged and lets Runs start.
 */
export function holdRunsUntilHostProxyApplied(applying: Promise<unknown>) {
  const held = appliedBeforeRuns
  const settled = applying.catch(() => undefined)
  appliedBeforeRuns = Promise.all([held, settled])
}

/** Settles once the proxy this process applies before its first Run is in place. */
export function hostProxyApplied() {
  return appliedBeforeRuns
}

/**
 * The network proxy module, loaded on its first use. A built app keeps it in a file of its own
 * beside the main bundle; the build sets `__OW_MAIN_LAZY_MODULES__` and so drops the import below
 * from the main bundle. Anything else that runs this source, such as a test, imports the module the
 * file is built from. A load that fails rejects and is tried again on the next call.
 */
const loadNetworkProxy = lazyModule<NetworkProxyApi>(async () => {
  loaded =
    typeof __OW_MAIN_LAZY_MODULES__ === 'undefined'
      ? await import('./network-proxy-api')
      : await loadNetworkProxyModule()
  return loaded
})

/** The network proxy module once loaded, for a caller that must not load it. */
export function loadedNetworkProxy() {
  return loaded
}

/**
 * Applies Pi's `httpProxy` setting and this process's proxy variables, loading the module only
 * when a proxy is set or the module already applied one. Call it once the login-shell environment
 * is in place, and again whenever it is refreshed. Resolves to why it could not be applied, or null.
 */
export async function refreshHostProxy() {
  if (loaded === null && !proxyIsSet(setting, liveProcessEnvironment())) return null
  try {
    const api = await loadNetworkProxy()
    return await api.applyHostProxy(setting, liveProcessEnvironment(), shellSessions)
  } catch (error) {
    logger.error('Could not apply the proxy', { error: describeError(error) })
    return `The proxy could not be applied: ${error instanceof Error ? error.message : String(error)}`
  }
}

/**
 * Applies Pi's `httpProxy` setting as it is now; `undefined` when it is not set. Resolves to why
 * the proxy could not be applied, or null.
 */
export function setHostProxySetting(value: string | undefined) {
  setting = value
  return refreshHostProxy()
}

/**
 * Pi's `httpProxy` setting read here, else the variables, for a process whose requests leave from
 * itself: the desktop app, with its Electron sessions pointed at the same proxy, and a command such
 * as `openwaggle update`. Without a proxy it reads the setting and loads nothing.
 */
export async function applyPiNetworkProxy(sessions: ShellProxyShape | null = null) {
  shellSessions = sessions
  return setHostProxySetting(await readPiHttpProxySetting())
}

/** What Settings > Connections > Network proxy shows, credentials hidden. */
export async function readNetworkProxyState() {
  return (await loadNetworkProxy()).readNetworkProxyState(liveProcessEnvironment())
}

/** Saves `address` as Pi's `httpProxy`, or removes it for an empty one, and applies it. */
export async function saveNetworkProxy(address: string) {
  const written = await (await loadNetworkProxy()).writeNetworkProxySetting(address)
  if (!written.ok) return written
  const failure = await setHostProxySetting(written.setting)
  if (failure !== null) {
    // The setting is written: the window shows it, and `problem` says why it is not in use.
    const refused: NetworkProxySaveResult = {
      ok: false,
      error: 'The address is saved, but it is not in use.',
      state: await readNetworkProxyState(),
    }
    return refused
  }
  const saved: NetworkProxySaveResult = { ok: true, state: await readNetworkProxyState() }
  return saved
}

/** What a shell command's output must hide of the credentials in its proxy `addresses`. */
export async function proxySecretsOf(addresses: readonly string[]) {
  return (await loadNetworkProxy()).proxySecrets(addresses)
}
