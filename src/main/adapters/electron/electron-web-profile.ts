import type { CommandLine } from 'electron'
import { limitChromiumHttpDiskCache } from './electron-chromium-cache-limit'
import { addChromiumFeature } from './chromium-feature-switch'

const AUDIO_SERVICE_OUT_OF_PROCESS = 'AudioServiceOutOfProcess'

/**
 * Run Chromium's audio service in the app process. Out of process it is a helper that starts with
 * the first Notification sound or voice input and never exits, 45 MB resident on macOS and about
 * 80 MB on Windows, for a few short tones. Keeps any features a `--disable-features` given on the
 * command line already turns off.
 */
export function runChromiumAudioServiceInProcess(
  commandLine: Pick<CommandLine, 'appendSwitch' | 'getSwitchValue'>,
) {
  addChromiumFeature(commandLine, 'disable-features', AUDIO_SERVICE_OUT_OF_PROCESS)
}

/**
 * Chromium's own profile (`sessionData`) under OpenWaggle's: bound its HTTP disk cache and keep
 * its audio service in process, all before the app is ready. `configureAppStoragePaths` created the
 * folder and repaired its DIPS database once already (`boot/profile-directories.ts`).
 */
export function prepareChromiumProfile(
  sessionDataPath: string,
  setSessionDataPath: (directory: string) => void,
  commandLine: Pick<CommandLine, 'appendSwitch' | 'hasSwitch' | 'getSwitchValue'>,
) {
  setSessionDataPath(sessionDataPath)
  limitChromiumHttpDiskCache(commandLine)
  runChromiumAudioServiceInProcess(commandLine)
}
