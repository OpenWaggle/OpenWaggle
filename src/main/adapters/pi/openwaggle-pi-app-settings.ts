import { getAgentDir } from '@earendil-works/pi-coding-agent'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Stream from 'effect/Stream'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import {
  type OpenWagglePiAppSettings,
  piUserAppSettings,
} from './openwaggle-pi-settings-app-overlay'
import { untilAborted } from './until-aborted'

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
/** Counts reads, so a slower earlier read never replaces what a later one found. */
let reads = 0

/** The user's own Pi values for OpenWaggle's settings, from their global Pi settings file. */
export function readPiUserAppSettingsFile() {
  return piUserSettings
}

function readPiUserSettings(file: string) {
  const read = (reads += 1)
  return FileSystem.FileSystem.use((fs) => fs.readFileString(file)).pipe(
    Effect.flatMap((content) => Effect.try(() => piUserAppSettings(content))),
    Effect.orElseSucceed(() => ({})),
    Effect.tap((settings) =>
      Effect.sync(() => {
        if (read === reads) piUserSettings = settings
      }),
    ),
  )
}

/**
 * Reads the user's global Pi settings file, then reads it again whenever its folder changes, so a
 * change the user makes while the app runs applies to the next Run. Resolves once the first read
 * is done, so no Run starts on OpenWaggle's defaults; the returned function stops following.
 */
export async function followPiUserAppSettingsFile(agentDir = getAgentDir()) {
  const file = platformPath().join(agentDir, PI_SETTINGS_FILE_NAME)
  const stop = new AbortController()
  const { promise: watchStarted, resolve: watching } = Promise.withResolvers<void>()
  const following = FileSystem.FileSystem.use((fs) =>
    // Pi makes its agent folder anyway; watching it finds a settings file created later.
    fs.makeDirectory(agentDir, { recursive: true }).pipe(
      Effect.andThen(
        fs.watch(agentDir, { onReady: () => watching() }).pipe(
          Stream.filter((event) => platformPath().basename(event.path) === PI_SETTINGS_FILE_NAME),
          Stream.interruptWhen(untilAborted(stop.signal)),
          Stream.runForEach(() => readPiUserSettings(file)),
        ),
      ),
    ),
  )
  // A folder that cannot be watched keeps the value first read.
  void runPlatformEffect(following)
    .catch(() => undefined)
    .finally(() => watching())
  // Read once the watch runs, so a change made meanwhile is not missed.
  await watchStarted
  await runPlatformEffect(readPiUserSettings(file))
  return () => {
    stop.abort()
    reads += 1
    piUserSettings = {}
  }
}
