import { writeAgentsCliError } from './agents-cli-output'
import { cliExitCodeForKind } from './cli-error'
import { flushCliOutput } from './cli-output-flush'
import { commandProcess } from './host-shell/command-process'

export function startAgentsCliIfRequested(argv: readonly string[]) {
  if (argv[0] !== 'agents') return false
  void commandProcess
    .ready()
    .then(async () => {
      // This CLI loads Settings and builds Pi runtimes in-process, as the Host does.
      const { installPiRuntimeIntegration } = await import('./runtime-pi-integration')
      await installPiRuntimeIntegration()
      const { runAgentsCli } = await import('./agents-cli')
      const exitCode = await runAgentsCli(argv.slice(1))
      await flushCliOutput()
      commandProcess.exit(exitCode)
    })
    .catch(async (error: unknown) => {
      const kind = writeAgentsCliError(
        error,
        argv.includes('--json'),
        process.stderr.write.bind(process.stderr),
      )
      await flushCliOutput().catch(() => undefined)
      commandProcess.exit(cliExitCodeForKind(kind))
    })
  return true
}
