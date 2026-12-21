import { startCommandCliIfRequested } from './command-cli-entry'
import { startSessionHostCliIfRequested } from './session-host-cli-entry'
import { startUpdateCliIfRequested } from './update-cli-entry'

/** The command groups of the desktop app's binary: every build's, its Host and its updater. */
export function startAppCliIfRequested(argv: readonly string[]) {
  return (
    startSessionHostCliIfRequested(argv) ||
    startUpdateCliIfRequested(argv) ||
    startCommandCliIfRequested(argv)
  )
}
