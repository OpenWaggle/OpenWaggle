/**
 * Whether a process's command line is a Session Host's, for the measurement scripts that find the
 * Host among an app's processes. Two launch shapes count: the Electron Host started with its
 * internal command (`session-host-internal`, how every current version starts it), and Electron
 * run as Node on the Host's Node entry, its boot entry or its bundle (`out/main/host-boot.js`,
 * `out/main/host-main.js`), how the Node Host change starts it. That change's AppImage launcher
 * shell names the entry too but is not the Host.
 *
 * The Performance Gate measures a pull request's build with main's copy of these scripts, so this
 * copy has to know a launch shape before the change that brings it merges, and it stays free of
 * imports from `src/main` for that reason.
 */
const ELECTRON_HOST_COMMAND = 'session-host-internal'
/** The entry path ends its argument, which is quoted when the path holds a space. */
const NODE_HOST_ENTRY = /[\\/]host-(?:boot|main)\.js(?:["'\s]|$)/u
/** The `$0` of the AppImage Host launcher shell that the Node Host change adds. */
const APPIMAGE_LAUNCHER_NAME = 'openwaggle-appimage-session-host'

export function isSessionHostCommandLine(commandLine: string) {
  if (commandLine.includes(APPIMAGE_LAUNCHER_NAME)) return false
  return commandLine.includes(ELECTRON_HOST_COMMAND) || NODE_HOST_ENTRY.test(commandLine)
}
