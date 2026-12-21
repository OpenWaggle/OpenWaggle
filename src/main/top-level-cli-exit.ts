import { exitAfterOutput, ignoreCliOutputStreamErrors, writeOutputAndExit } from './cli-output-exit'
import { bootShell } from './desktop-shell/boot-shell'

export { ignoreCliOutputStreamErrors }

function exitApp(exitCode: number) {
  bootShell.exit(exitCode)
}

/**
 * Commands run without a window. On macOS the Electron app would otherwise register as a
 * regular app and show a Dock icon for as long as the command runs.
 */
export function hideCliFromDock(platform: NodeJS.Platform) {
  if (platform === 'darwin') bootShell.setActivationPolicy('accessory')
}

export function exitAfterCliOutput(exitCode: number) {
  return exitAfterOutput(exitCode, exitApp)
}

/** Writes a command's output, then exits with its code once the output has drained. */
export function writeCliOutputAndExit(
  write: () => Promise<void> | void,
  exitCode: number,
  writeStderr: (text: string) => Promise<void>,
) {
  writeOutputAndExit({ write, exitCode, writeStderr, exit: exitApp })
}
