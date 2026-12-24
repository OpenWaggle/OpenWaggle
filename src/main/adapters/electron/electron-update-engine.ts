import { type AppUpdater, autoUpdater } from 'electron-updater'
import type { UpdateEngineShape } from '../../ports/desktop-shell/update-engine'
import { loadedNetworkProxy } from '../network-proxy/network-proxy-module'

/**
 * electron-updater. Its `autoUpdater` getter creates the platform updater on first use, so every
 * method reads it when called and nothing touches it at import.
 */
function updater() {
  return autoUpdater
}

let answeringProxySignIn = false

/**
 * electron-updater asks for a proxy's credentials through its `login` event. A proxy whose
 * address carries them is answered (ADR 0107); any other request is turned down, since one left
 * unanswered keeps the update check waiting.
 */
function answerProxySignIn(engine: AppUpdater) {
  if (answeringProxySignIn) return
  answeringProxySignIn = true
  engine.on('login', (authInfo, callback) => {
    // No proxy, no network proxy module, and no credentials to give. Imported directly, not
    // through ShellProxy: that would create this lazily made updater as soon as a proxy is set.
    const signIn = loadedNetworkProxy()?.proxySignIn(authInfo, 'updater') ?? null
    // It is Electron's ClientRequest `login` callback, which cancels when called with no
    // credentials; electron-updater's type asks for both.
    if (signIn === null) Reflect.apply(callback, undefined, [])
    else callback(signIn.username, signIn.password)
  })
}

function subscribe(event: Parameters<AppUpdater['on']>[0], handler: (...args: never[]) => void) {
  updater().on(event, handler)
  return () => {
    updater().off(event, handler)
  }
}

export const electronUpdateEngine: UpdateEngineShape = {
  configure: ({ feedChannel, allowPrerelease }) => {
    const engine = updater()
    engine.channel = feedChannel
    engine.allowPrerelease = allowPrerelease
    // The channel setter enables downgrade support. OpenWaggle channels may widen
    // eligibility, but they must never replace a newer installed version with an older one.
    engine.allowDowngrade = false
    engine.logger = null
    answerProxySignIn(engine)
  },
  setAutoDownload: (autoDownload) => {
    updater().autoDownload = autoDownload
  },
  setFeed: (feed) => updater().setFeedURL(feed),
  cancelInstallOnQuit: () => {
    updater().autoInstallOnAppQuit = false
  },
  checkForUpdates: () =>
    updater()
      .checkForUpdates()
      .then((result) =>
        result?.isUpdateAvailable
          ? {
              version: result.updateInfo.version,
              download: result.downloadPromise ?? null,
              cancelDownload: () => result.cancellationToken?.cancel(),
            }
          : null,
      ),
  quitAndInstall: ({ silent, relaunch }) => updater().quitAndInstall(silent, relaunch),
  onCheckingForUpdate: (listener) => subscribe('checking-for-update', () => listener()),
  onUpdateAvailable: (listener) =>
    subscribe('update-available', (info: { readonly version: string }) => listener(info.version)),
  onUpdateNotAvailable: (listener) => subscribe('update-not-available', () => listener()),
  onDownloadProgress: (listener) =>
    subscribe('download-progress', (progress: { readonly percent: number }) =>
      listener(progress.percent),
    ),
  onUpdateDownloaded: (listener) =>
    subscribe('update-downloaded', (info: { readonly version: string }) => listener(info.version)),
  onError: (listener) => subscribe('error', (error: Error) => listener(error)),
}
