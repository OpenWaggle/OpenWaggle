import { writeAccessCliError } from './access-cli-output'
import { flushCliOutput } from './cli-output-flush'
import { sessionCliExitCodeForError } from './session-cli-exit-status'
import { commandProcess } from './host-shell/command-process'

export function startAccessCliIfRequested(argv: readonly string[]) {
  if (argv[0] !== 'access') return false
  void commandProcess
    .ready()
    .then(async () => {
      const { runAccessCli } = await import('./access-cli')
      const exitCode = await runAccessCli(argv.slice(1))
      await flushCliOutput()
      commandProcess.exit(exitCode)
    })
    .catch(async (error: unknown) => {
      const kind = writeAccessCliError(error, argv.includes('--json'))
      await flushCliOutput().catch(() => undefined)
      commandProcess.exit(sessionCliExitCodeForError(kind))
    })
  return true
}
