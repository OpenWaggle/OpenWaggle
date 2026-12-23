/**
 * An XDG base folder variable's value, or undefined when it is unset, empty or not an absolute
 * path, which the XDG Base Directory spec says to ignore. The Node Host shell, the server CLI and
 * the Host service scripts (`desktop-host-service.sh`, `scripts/appimage-session-host.sh`) all
 * follow this rule, so each finds the folders the others use.
 */
export function xdgBaseFolder(value: string | undefined) {
  return value?.startsWith('/') ? value : undefined
}

/**
 * The XDG base folders the desktop app drops, for parity with the standalone Host shell and the
 * server CLI, which read these through `xdgBaseFolder` and so ignore the same values. On Linux,
 * Electron takes `appData` (and so `userData` and `logs`) from `XDG_CONFIG_HOME` and `cache` from
 * `XDG_CACHE_HOME`.
 */
const ELECTRON_XDG_BASE_FOLDERS = ['XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME'] as const

/**
 * Removes each of those variables that `xdgBaseFolder` ignores from `environment`, on Linux only.
 * Chromium's `GetXDGDirectory` takes any non-empty value as it is, so a relative `XDG_CONFIG_HOME`
 * would put the desktop app's `userData` under its working directory while the standalone Host
 * uses `~/.config` (#712). The boot shim runs this as its first statement, before Electron
 * resolves a path, and every process the app starts inherits the result.
 */
export function dropIgnoredXdgBaseFolders(
  environment: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
) {
  if (platform !== 'linux') return
  // Deleting a variable that is not set changes nothing, so an unset one needs no check.
  for (const name of ELECTRON_XDG_BASE_FOLDERS) {
    if (xdgBaseFolder(environment[name]) === undefined) Reflect.deleteProperty(environment, name)
  }
}
