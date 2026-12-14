import { CLI_EXIT } from './cli-error'
import { flushCliOutput } from './cli-output-flush'
import { appLifecycle } from './desktop-shell/app-lifecycle'
import { env } from './env'
import { configureAppStoragePaths } from './session-data'

export function startBrowserCliIfRequested(argv: readonly string[]) {
  if (argv[0] !== 'browser') return false
  const reportFailure = async (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    process.stderr.write(`openwaggle browser failed: ${message}\n`)
    await flushCliOutput().catch(() => undefined)
    appLifecycle.exit(CLI_EXIT.FAILURE)
  }
  try {
    configureAppStoragePaths(env.OPENWAGGLE_USER_DATA_DIR)
    void appLifecycle
      .whenReady()
      .then(async () => {
        const { runBrowserCli } = await import('./browser-cli')
        const exitCode = await runBrowserCli(argv.slice(1))
        await flushCliOutput()
        appLifecycle.exit(exitCode)
      })
      .catch(reportFailure)
  } catch (error) {
    void reportFailure(error)
  }
  return true
}
