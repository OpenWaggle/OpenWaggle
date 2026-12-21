import { flushCliOutput } from './cli-output-flush'
import { commandProcess } from './host-shell/command-process'

const FAILURE_EXIT_CODE = 1

export function startUpdateCliIfRequested(argv: readonly string[]) {
  if (argv[0] !== 'update') return false
  void commandProcess
    .ready()
    .then(async () => {
      const { runUpdateCli } = await import('./update-cli')
      const result = await runUpdateCli(argv.slice(1))
      await flushCliOutput()
      if (!result.updaterOwnsExit) commandProcess.exit(result.exitCode)
    })
    .catch(async (error: unknown) => {
      process.stderr.write(`error: ${error instanceof Error ? error.message : String(error)}\n`)
      await flushCliOutput().catch(() => undefined)
      commandProcess.exit(FAILURE_EXIT_CODE)
    })
  return true
}
