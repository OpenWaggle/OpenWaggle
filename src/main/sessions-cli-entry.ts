import { HIVE_CLI_COMMAND } from '@shared/constants/hive'
import { flushCliOutput } from './cli-output-flush'
import { sessionCliExitCodeForError } from './session-cli-exit-status'
import { writeSessionsCliError } from './sessions-cli-output'
import { commandProcess } from './host-shell/command-process'

/** `openwaggle hive <subcommand>`; the former `sessions` and `delegations` groups are gone (ADR 0053). */
export function startHiveCliIfRequested(argv: readonly string[]) {
  if (argv[0] !== HIVE_CLI_COMMAND) return false
  void commandProcess
    .ready()
    .then(async () => {
      const { runSessionsCli } = await import('./sessions-cli')
      const exitCode = await runSessionsCli(argv.slice(1))
      await flushCliOutput()
      commandProcess.exit(exitCode)
    })
    .catch(async (error: unknown) => {
      const kind = writeSessionsCliError(error, argv.includes('--json') || argv.includes('--jsonl'))
      await flushCliOutput().catch(() => undefined)
      commandProcess.exit(sessionCliExitCodeForError(kind))
    })
  return true
}
