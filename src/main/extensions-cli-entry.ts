import { cliExitCodeForKind } from './cli-error'
import { flushCliOutput } from './cli-output-flush'
import { writeCliStdout } from './cli-stdout'
import { commandProcess } from './host-shell/command-process'
import { writeSessionsCliError } from './sessions-cli-output'

export function startExtensionsCliIfRequested(argv: readonly string[]) {
  if (argv[0] !== 'extensions') return false

  void commandProcess
    .ready()
    .then(async () => {
      // Every command runs in the Session Host; this process only sends it.
      const [{ runExtensionsCli }, { createExtensionsCliHost }] = await Promise.all([
        import('./extensions-cli'),
        import('./extensions-cli-host'),
      ])
      const exitCode = await runExtensionsCli(argv.slice(1), {
        host: createExtensionsCliHost(),
        log: (text) => void writeCliStdout(`${text}\n`),
        error: (text) => process.stderr.write(`${text}\n`),
        workingDirectory: process.cwd(),
      })
      await flushCliOutput()
      commandProcess.exit(exitCode)
    })
    .catch(async (error: unknown) => {
      const kind = writeSessionsCliError(
        error,
        argv.includes('--json'),
        process.stderr.write.bind(process.stderr),
      )
      await flushCliOutput().catch(() => undefined)
      commandProcess.exit(cliExitCodeForKind(kind))
    })
  return true
}
