import path from 'node:path'

/**
 * An absolute path as text that is the same on every OS: forward slashes, no doubled separator.
 * Vite writes module ids with forward slashes on Windows too, while `path.resolve` there gives
 * backslashes, so a path the build computed is compared with an id only through this. A unit test on
 * any OS then shows the Windows match.
 */
export function comparablePath(file: string) {
  return path.posix.normalize(file.replaceAll('\\', '/'))
}
