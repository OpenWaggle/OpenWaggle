import { flushCliOutput } from './cli-output-flush'
import { commandProcess } from './host-shell/command-process'
import { sessionCliExitCodeForError } from './session-cli-exit-status'
import { writeSessionsCliError } from './sessions-cli-output'

export function startWaggleCliIfRequested(argv: readonly string[]) {
  if (argv[0] !== 'waggle') return false
  void commandProcess
    .ready()
    .then(async () => {
      const { runWaggleCli } = await import('./waggle-cli')
      const exitCode = await runWaggleCli(argv.slice(1))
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
