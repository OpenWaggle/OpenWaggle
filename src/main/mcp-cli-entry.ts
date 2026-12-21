import { flushCliOutput } from './cli-output-flush'
import { commandProcess } from './host-shell/command-process'

const FAILURE_EXIT_CODE = 1

export function startMcpCliIfRequested(argv: readonly string[]) {
  if (argv[0] !== 'mcp') return false

  void commandProcess
    .ready()
    .then(async () => {
      // This CLI loads Settings and builds Pi runtimes in-process, as the Host does.
      const { installPiRuntimeIntegration } = await import('./runtime-pi-integration')
      await installPiRuntimeIntegration()
      const { runMcpCli } = await import('./mcp-cli')
      const exitCode = await runMcpCli(argv.slice(1))
      await flushCliOutput()
      commandProcess.exit(exitCode)
    })
    .catch(async (error: unknown) => {
      process.stderr.write(`error: ${error instanceof Error ? error.message : String(error)}\n`)
      await flushCliOutput().catch(() => undefined)
      commandProcess.exit(FAILURE_EXIT_CODE)
    })
  return true
}
