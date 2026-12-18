import * as Effect from 'effect/Effect'
import * as Path from 'effect/Path'
import type { HostAppPathsShape } from '../../host-shell/app-paths'

/** The package name; Electron names a released build's `userData` after it (ADR 0032). */
const RELEASED_PROFILE_NAME = 'openwaggle'
const LOGS_DIRECTORY_NAME = 'logs'

/** What the Host state root is resolved from; the composition root reads each value once. */
export interface HostStateRootInput {
  readonly platform: NodeJS.Platform
  readonly homeDirectory: string
  /** `OPENWAGGLE_USER_DATA_DIR`: a relocated profile (QA, tests, a launching desktop app). */
  readonly userDataOverride?: string
  readonly xdgConfigHome?: string
  readonly appData?: string
  /** A Dev build's own product name; a released build uses `openwaggle` (ADR 0032). */
  readonly devProductName: string | null
  /** The directory the Host bundle runs from (`out/main`); the install root is two levels up. */
  readonly mainDirectory: string
}

/**
 * The Host state root: the directory Electron's `app.getPath('userData')` gives the same build,
 * so a Host started by the desktop app and one started outside Electron share Sessions, settings
 * and credentials. `logs` follows Electron too (`~/Library/Logs/<name>` on macOS, `<userData>/logs`
 * elsewhere), and a relocated profile keeps its own logs, as `configureAppStoragePaths` does.
 */
export const makeHostStateRootPaths = (input: HostStateRootInput) =>
  Effect.gen(function* () {
    const path = yield* Path.Path
    const profileName = input.devProductName ?? RELEASED_PROFILE_NAME
    const appData =
      input.platform === 'darwin'
        ? path.join(input.homeDirectory, 'Library', 'Application Support')
        : input.platform === 'win32'
          ? (input.appData ?? path.join(input.homeDirectory, 'AppData', 'Roaming'))
          : (input.xdgConfigHome ?? path.join(input.homeDirectory, '.config'))
    const defaultUserData = path.join(appData, profileName)
    const overridden =
      input.userDataOverride !== undefined &&
      path.resolve(input.userDataOverride) !== path.resolve(defaultUserData)
    const userData =
      overridden && input.userDataOverride !== undefined
        ? path.resolve(input.userDataOverride)
        : defaultUserData
    const logs =
      !overridden && input.platform === 'darwin'
        ? path.join(input.homeDirectory, 'Library', 'Logs', profileName)
        : path.join(userData, LOGS_DIRECTORY_NAME)
    const appRoot = path.resolve(input.mainDirectory, '..', '..')
    const paths: HostAppPathsShape = {
      userData: () => userData,
      logs: () => logs,
      appRoot: () => appRoot,
    }
    return paths
  })
