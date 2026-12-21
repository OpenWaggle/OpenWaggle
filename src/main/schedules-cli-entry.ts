import { flushCliOutput } from './cli-output-flush'
import { sessionCliExitCodeForError } from './session-cli-exit-status'
import { writeSessionsCliError } from './sessions-cli-output'
import { commandProcess } from './host-shell/command-process'

export function startSchedulesCliIfRequested(argv: readonly string[]) {
  if (argv[0] !== 'schedules') return false
  void commandProcess
    .ready()
    .then(async () => {
      const { runSchedulesCli } = await import('./schedules-cli')
      const exitCode = await runSchedulesCli(argv.slice(1))
      await flushCliOutput()
      commandProcess.exit(exitCode)
    })
    .catch(async (error: unknown) => {
      const kind = writeSessionsCliError(error, argv.includes('--json'))
      await flushCliOutput().catch(() => undefined)
      commandProcess.exit(sessionCliExitCodeForError(kind))
    })
  return true
}
