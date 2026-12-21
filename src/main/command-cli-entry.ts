import { startAccessCliIfRequested } from './access-cli-entry'
import { startAgentsCliIfRequested } from './agents-cli-entry'
import { startBrowserCliIfRequested } from './browser-cli-entry'
import { startMcpCliIfRequested } from './mcp-cli-entry'
import { startRecoveryCliIfRequested } from './recovery-cli-entry'
import { startSchedulesCliIfRequested } from './schedules-cli-entry'
import { startHiveCliIfRequested } from './sessions-cli-entry'

/**
 * The command groups every build runs: the desktop app's binary (`app-cli-entry.ts`, which adds
 * its own) and the standalone build's Node entry (`node-command-entry.ts`, ADR 0095).
 */
export function startCommandCliIfRequested(argv: readonly string[]) {
  return (
    startAccessCliIfRequested(argv) ||
    startHiveCliIfRequested(argv) ||
    startSchedulesCliIfRequested(argv) ||
    startAgentsCliIfRequested(argv) ||
    startRecoveryCliIfRequested(argv) ||
    startBrowserCliIfRequested(argv) ||
    startMcpCliIfRequested(argv)
  )
}
