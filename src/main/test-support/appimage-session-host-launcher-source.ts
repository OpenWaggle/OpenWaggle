import path from 'node:path'

/**
 * The AppImage Host launcher in the repository, which electron-builder ships as the app resource
 * `APPIMAGE_SESSION_HOST_LAUNCHER_RESOURCE` and the launcher's tests run.
 */
export const APPIMAGE_SESSION_HOST_LAUNCHER_SOURCE = 'scripts/appimage-session-host.sh'

/** The launcher's absolute path in this checkout. */
export const appImageSessionHostLauncherSourcePath = path.resolve(
  __dirname,
  '..',
  '..',
  '..',
  APPIMAGE_SESSION_HOST_LAUNCHER_SOURCE,
)
