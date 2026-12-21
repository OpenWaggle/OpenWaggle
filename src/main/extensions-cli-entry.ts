import { cliExitCodeForKind } from './cli-error'
import { flushCliOutput } from './cli-output-flush'
import { writeCliStdout } from './cli-stdout'
import { appLifecycle } from './desktop-shell/app-lifecycle'
import { env } from './env'
import { configureAppStoragePaths } from './session-data'
import { writeSessionsCliError } from './sessions-cli-output'

export function startExtensionsCliIfRequested(argv: readonly string[]) {
  if (argv[0] !== 'extensions') return false

  configureAppStoragePaths(env.OPENWAGGLE_USER_DATA_DIR)
  void appLifecycle
    .whenReady()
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
      appLifecycle.exit(exitCode)
    })
    .catch(async (error: unknown) => {
      const kind = writeSessionsCliError(
        error,
        argv.includes('--json'),
        process.stderr.write.bind(process.stderr),
      )
      await flushCliOutput().catch(() => undefined)
      appLifecycle.exit(cliExitCodeForKind(kind))
    })
  return true
}
