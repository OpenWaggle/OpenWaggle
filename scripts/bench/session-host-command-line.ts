/**
 * Whether a process's command line is a Session Host's, for the measurement scripts that find the
 * Host among an app's processes: the Electron Host that versions before ADR 0090 start with their
 * internal command, or Electron as Node running the Host's Node entry (ADR 0090), through its boot
 * entry or its bundle. An AppImage's launcher shell names the entry too but is not the Host.
 *
 * The Performance Gate measures a pull request's build with main's copy of these scripts, so this
 * copy has to know a launch shape before the change that brings it merges, and it stays free of
 * imports from `src/main` for that reason: the same file lands on main first.
 */
const ELECTRON_HOST_COMMAND = 'session-host-internal'
const NODE_HOST_ENTRY = /[\\/]host-(?:boot|main)\.js(?:\s|$)/u
/** The `$0` of an AppImage's Host launcher shell (`scripts/appimage-session-host.sh`). */
const APPIMAGE_LAUNCHER_NAME = 'openwaggle-appimage-session-host'

export function isSessionHostCommandLine(commandLine: string) {
  if (commandLine.includes(APPIMAGE_LAUNCHER_NAME)) return false
  return commandLine.includes(ELECTRON_HOST_COMMAND) || NODE_HOST_ENTRY.test(commandLine)
}
