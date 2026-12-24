import { getAgentDir } from '@earendil-works/pi-coding-agent'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { type NativeFileWatch, watchPathNatively } from '../file-watching/native-file-watch'
import { fileStatus } from '../protected-files/protected-files'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import {
  type OpenWagglePiAppSettings,
  piUserAppSettings,
} from './openwaggle-pi-settings-app-overlay'
import { piHttpProxySetting } from './pi-http-proxy-setting'

let latest: Settings | undefined

/** The Host passes in the Settings it may act on, as they load and change. */
export function setOpenWagglePiAppSettingsSource(settings: Settings | undefined) {
  latest = settings
}

/**
 * OpenWaggle first, then Pi: a setting the user chose in OpenWaggle wins. Any other follows the
 * user's own Pi settings as they are now, read again each time, so a change to them while the app
 * runs applies to the next Run; OpenWaggle's default applies when Pi has no value.
 */
export function openWagglePiAppSettingsFrom(
  settings: Settings,
  readPiUser: () => Partial<OpenWagglePiAppSettings> = readPiUserAppSettingsFile,
) {
  const chosen = settings.piRuntimeSettingsChosen
  let piUser: Partial<OpenWagglePiAppSettings> | undefined
  const fromPi = () => {
    piUser ??= chosen.codemodeEnabled && chosen.cacheWarming ? {} : readPiUser()
    return piUser
  }
  return {
    codemodeEnabled: chosen.codemodeEnabled
      ? settings.codemodeEnabled
      : (fromPi().codemodeEnabled ?? DEFAULT_SETTINGS.codemodeEnabled),
    cacheWarming: chosen.cacheWarming
      ? settings.cacheWarming
      : (fromPi().cacheWarming ?? DEFAULT_SETTINGS.cacheWarming),
  }
}

/**
 * The OpenWaggle settings with a Pi equivalent, read when a Pi runtime is built so each Run uses
 * the current choice. Before Settings load, the user's Pi values or OpenWaggle's defaults apply.
 */
export function currentOpenWagglePiAppSettings() {
  return openWagglePiAppSettingsFrom(latest ?? DEFAULT_SETTINGS)
}

const PI_SETTINGS_FILE_NAME = 'settings.json'

/** The user's own Pi values, as {@link followPiUserAppSettingsFile} last read them. */
let piUserSettings: Partial<OpenWagglePiAppSettings> = {}
/** Pi's `httpProxy` as last read, and who is told when it changes (the Host's proxy, ADR 0107). */
let piHttpProxy: string | undefined
const piHttpProxyListeners = new Set<(value: string | undefined) => void>()
/** Counts reads, so a slower earlier read never replaces what a later one found. */
let reads = 0
/** The followed file and what its stat was when it was last read; null when nothing is followed. */
let followed: { readonly file: string; version: string } | null = null
/** The most recent read; an earlier one's result is dropped, so this is the one to wait for. */
let latestRead: Promise<void> = Promise.resolve()

/** Starts a read of `file` that replaces whatever an earlier, slower read finds. */
function startRead(file: string) {
  latestRead = runPlatformEffect(readPiUserSettings(file))
  return latestRead
}

/**
 * Waits until the most recent read has finished. A watch event may start a read while another
 * runs (on macOS one can report the write made just before the watch started), and the earlier
 * read's result is then dropped: waiting for it alone would leave nothing read yet.
 */
async function readsSettled() {
  let current: Promise<void>
  do {
    current = latestRead
    await current
  } while (current !== latestRead)
}

/** The user's own Pi values for OpenWaggle's settings, from their global Pi settings file. */
export function readPiUserAppSettingsFile() {
  return piUserSettings
}

/**
 * What tells one version of the file from the next: its inode, size, and modification and change
 * times with Node's fraction of a millisecond (protected-files' `fileStatus`), so a same-size
 * rewrite within one millisecond is a new version; Effect's `File.Info` keeps whole milliseconds.
 */
function fileVersion(file: string) {
  return Effect.tryPromise(() => fileStatus(file)).pipe(
    Effect.map((status) =>
      [status.inode, status.size, status.modifiedMs, status.changedMs].join(':'),
    ),
    Effect.orElseSucceed(() => 'unreadable'),
  )
}

/** Tells each listener of Pi's `httpProxy` when it changed. */
function setPiHttpProxy(value: string | undefined) {
  if (value === piHttpProxy) return
  piHttpProxy = value
  for (const listener of piHttpProxyListeners) listener(value)
}

/** Calls `listener` with Pi's `httpProxy` now and whenever a read finds it changed. */
export function onPiHttpProxySetting(listener: (value: string | undefined) => void) {
  piHttpProxyListeners.add(listener)
  listener(piHttpProxy)
  return () => {
    piHttpProxyListeners.delete(listener)
  }
}

function readPiUserSettings(file: string) {
  const read = (reads += 1)
  return Effect.gen(function* () {
    const version = yield* fileVersion(file)
    const content = yield* FileSystem.FileSystem.use((fs) => fs.readFileString(file)).pipe(
      Effect.orElseSucceed(() => undefined),
    )
    const settings = yield* Effect.try(() =>
      content === undefined ? {} : piUserAppSettings(content),
    ).pipe(Effect.orElseSucceed(() => ({})))
    if (read !== reads) return
    piUserSettings = settings
    setPiHttpProxy(piHttpProxySetting(content))
    if (followed?.file === file) followed.version = version
  })
}

/**
 * Called as a Pi runtime is built: reads the followed file again when it changed since it was last
 * read. The folder watch normally has, but a watch that could not start or stopped (no inotify
 * watches left, a folder that cannot be watched) or one that lost track of changes would otherwise
 * leave the Host on stale values for its life.
 */
export async function refreshPiUserAppSettings() {
  const current = followed
  if (!current) return
  const version = await runPlatformEffect(fileVersion(current.file))
  if (version === current.version) return
  void startRead(current.file)
  await readsSettled()
}

/**
 * Reads the user's global Pi settings file, then reads it again whenever its folder changes, so a
 * change the user makes while the app runs applies to the next Run; `refreshPiUserAppSettings`
 * covers a watch that is not running. The watch is the operating system's own
 * (adapters/file-watching): it does not hold the process open, and an event without a file name,
 * which says the watcher lost track of what changed, reads the file again too. Resolves once the
 * first read is done, so no Run starts on OpenWaggle's defaults; the returned function stops
 * following.
 */
export async function followPiUserAppSettingsFile(agentDir = getAgentDir()) {
  const file = platformPath().join(agentDir, PI_SETTINGS_FILE_NAME)
  const current = { file, version: '' }
  followed = current
  const reread = () => void startRead(file)
  // Pi makes its agent folder anyway; watching it finds a settings file created later.
  await runPlatformEffect(
    FileSystem.FileSystem.use((fs) => fs.makeDirectory(agentDir, { recursive: true })),
  ).catch(() => undefined)
  let watch: NativeFileWatch | undefined
  try {
    // Started before the first read. On macOS the event stream starts asynchronously, so a change
    // made in that moment can go unreported; the next Pi runtime's build reads it (refresh above).
    watch = watchPathNatively(agentDir, { recursive: false }, (name) => {
      if (name === null || platformPath().basename(name) === PI_SETTINGS_FILE_NAME) reread()
    })
    watch.onError(() => watch?.close())
  } catch {
    // A folder that cannot be watched is read again as each Pi runtime is built.
  }
  void startRead(file)
  await readsSettled()
  return () => {
    watch?.close()
    if (followed === current) followed = null
    reads += 1
    piUserSettings = {}
  }
}
