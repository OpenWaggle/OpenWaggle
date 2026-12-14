/**
 * The file the main build emits from `src/main/host-main.ts` beside the main bundle: the Session
 * Host's Node entry, which the desktop app starts with Electron as Node and a standalone Host runs
 * on Node (ADR 0084, scripts/vite/main-host-entry.ts). Kept free of imports: the boot shim reads it.
 */
export const HOST_MAIN_FILE_NAME = 'host-main.js'

const ELECTRON_HOST_COMMAND = 'session-host-internal'
const NODE_HOST_ENTRY = /[\\/]host-main\.js(?:\s|$)/u

/**
 * Whether a process's command line is a Session Host's: Electron as Node running the Node entry,
 * or the Electron Host an AppImage or an older version starts with its internal command. For the
 * measurement scripts, which find the Host among an app's processes.
 */
export function isSessionHostCommandLine(commandLine: string) {
  return commandLine.includes(ELECTRON_HOST_COMMAND) || NODE_HOST_ENTRY.test(commandLine)
}
