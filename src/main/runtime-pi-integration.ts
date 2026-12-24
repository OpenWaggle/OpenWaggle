/**
 * Wires the Pi adapter's settings and prompt cache warming into the Host: the Pi adapter imports
 * no store and subscribes to nothing on its own, and the Host reaches warming only through the
 * PromptCacheWarming port.
 */
import {
  holdRunsUntilHostProxyApplied,
  setHostProxySetting,
} from './adapters/network-proxy/network-proxy-module'
import { forgetModelFallbackNotice } from './adapters/pi/agent-kernel/interaction-ui-context'
import { idleCacheWarming } from './adapters/pi/agent-kernel/pi-idle-cache-warming'
import { forgetRunExtensionCommands } from './adapters/pi/agent-kernel/run-extension-commands'
import {
  currentOpenWagglePiAppSettings,
  followPiUserAppSettingsFile,
  onPiHttpProxySetting,
  readPiUserAppSettingsFile,
  setOpenWagglePiAppSettingsSource,
} from './adapters/pi/openwaggle-pi-app-settings'
import { installPromptCacheWarming, promptCacheWarming } from './application/prompt-cache-warming'
import { onSessionRemoved } from './application/session-removal-hooks'
import { onAuthoritativeSettingsChange } from './store/authoritative-settings'
import { configurePiUserRuntimeSettingsReader } from './store/settings/pi-runtime-settings'

let installed: Promise<() => void> | undefined

/**
 * Idempotent. Resolves once the user's own Pi settings are read, so no Run starts on OpenWaggle's
 * defaults, with the function that undoes it, for tests.
 */
export function installPiRuntimeIntegration() {
  installed ??= install()
  return installed
}

async function install() {
  const stopFollowingPiSettings = await followPiUserAppSettingsFile()
  // Pi's `httpProxy` is the Host's proxy (ADR 0107), applied as the file changes. The listener is
  // called at once with the saved value, and Runs wait for that first apply.
  let firstApply: Promise<unknown> | undefined
  const removeProxySetting = onPiHttpProxySetting((value) => {
    const applied = setHostProxySetting(value)
    firstApply ??= applied
  })
  if (firstApply) holdRunsUntilHostProxyApplied(firstApply)
  // Settings OpenWaggle shares with Pi fall back to the user's own Pi values until chosen here.
  const removeFallback = configurePiUserRuntimeSettingsReader(readPiUserAppSettingsFile)
  const removeWarming = installPromptCacheWarming(idleCacheWarming)
  // Archiving or deleting a Session, Hive cleanup of a Worker included, ends its cache warming.
  // Removal hooks run before the Pi file is archived or deleted, so no warming session writes it.
  const removeHook = onSessionRemoved(async (sessionId) => {
    promptCacheWarming().closeSession(sessionId)
    forgetModelFallbackNotice(sessionId)
    forgetRunExtensionCommands(sessionId)
  })
  const unsubscribe = onAuthoritativeSettingsChange((settings) => {
    setOpenWagglePiAppSettingsSource(settings)
    // A Pi session reads `cacheWarming` once, when it is built, so the Host applies a change.
    if (settings) promptCacheWarming().applyMode(currentOpenWagglePiAppSettings().cacheWarming)
  })
  return () => {
    removeProxySetting()
    stopFollowingPiSettings()
    unsubscribe()
    removeHook()
    removeWarming()
    removeFallback()
    setOpenWagglePiAppSettingsSource(undefined)
    installed = undefined
  }
}
