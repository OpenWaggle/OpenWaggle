import { prepareProfileDirectories, SESSION_DATA_DIRECTORY_NAME } from './boot/profile-directories'
import { appPaths } from './desktop-shell/app-paths'
import { platformPath } from './platform/platform-services'
import type { AppPathsShape } from './ports/desktop-shell/app-paths'
import { configureSessionScratchNamespace } from './utils/session-scratch-directory'

const LOGS_DIRECTORY_NAME = 'logs'

/** The part of `AppPaths` that places this process's profile. */
export type AppStoragePaths = Pick<
  AppPathsShape,
  'userData' | 'setUserData' | 'setLogs' | 'setWebProfileData'
>

/**
 * The profile this process uses, and whether it overrides Electron's default one. The GUI launches
 * the Session Host with OPENWAGGLE_USER_DATA_DIR naming its own profile, even the default one. That
 * is not an override, so the Host logs where the GUI does: bug reports and Open Logs read the
 * Host's file beside the GUI's (ADR 0037).
 */
function profileOf(overrideUserDataPath: string | undefined, paths: AppStoragePaths) {
  // Without an override, a default Electron cannot resolve still fails the start: there is no
  // profile to start with.
  if (overrideUserDataPath === undefined) return { path: paths.userData(), overridden: false }
  let defaultUserDataPath: string
  try {
    defaultUserDataPath = paths.userData()
  } catch {
    // On Windows Electron throws "Failed to get 'userData' path" when the home folder has no
    // AppData\Roaming, as the scratch homes of QA and the nightly canary do (#579). A default that
    // cannot be resolved is not the profile the override names.
    return { path: overrideUserDataPath, overridden: true }
  }
  const path = platformPath()
  return path.resolve(overrideUserDataPath) === path.resolve(defaultUserDataPath)
    ? { path: defaultUserDataPath, overridden: false }
    : { path: overrideUserDataPath, overridden: true }
}

/**
 * Points this process at its profile, and creates the profile's folders before Electron is ready
 * (`boot/profile-directories.ts`, synchronous: Chromium opens its profile before an asynchronous
 * platform effect could finish). A command or the Session Host fails at once when a profile folder
 * cannot be made; the desktop window passes `best-effort` and fails where the profile is used.
 */
export function configureAppStoragePaths(
  overrideUserDataPath?: string,
  paths: AppStoragePaths = appPaths,
  options: { readonly profileFolders?: 'required' | 'best-effort' } = {},
) {
  const { path: userDataPath, overridden } = profileOf(overrideUserDataPath, paths)
  paths.setUserData(userDataPath)
  prepareProfileDirectories(() => userDataPath, {
    required: (options.profileFolders ?? 'required') === 'required',
  })
  // An overridden profile (QA, tests, OPENWAGGLE_USER_DATA_DIR) keeps its logs too, the shell's
  // and the Session Host's file, instead of writing to the real ~/Library/Logs/<app>.
  if (overridden) {
    paths.setLogs(platformPath().join(userDataPath, LOGS_DIRECTORY_NAME))
  }
  // The GUI captures Session images from scratch directories too, so it must agree with the Host.
  configureSessionScratchNamespace(userDataPath)

  const sessionDataPath = platformPath().join(userDataPath, SESSION_DATA_DIRECTORY_NAME)
  paths.setWebProfileData(sessionDataPath)
}
