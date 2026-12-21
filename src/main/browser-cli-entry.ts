import { Effect } from 'effect'
import { HostBrowserDirectoryLive } from './adapters/host-browser/host-browser-directory-live'
import { loadHostBrowser } from './adapters/host-browser/host-browser-module'
import { CLI_EXIT } from './cli-error'
import { flushCliOutput } from './cli-output-flush'
import { writeCliStdout } from './cli-stdout'
import { PlatformServicesLive } from './platform/platform-services'
import { HostBrowserDirectory } from './ports/host-browser-directory'
import { commandProcess } from './host-shell/command-process'

/**
 * `openwaggle browser`, whose code is the Session Host browser module (host-browser-module.ts),
 * loaded only when the command runs.
 */
async function runBrowserCli(args: readonly string[]) {
  const api = await loadHostBrowser()
  return Effect.runPromise(
    Effect.gen(function* () {
      const directory = yield* HostBrowserDirectory
      return yield* api.runBrowserCli(args, {
        root: directory.root(),
        write: writeCliStdout,
        writeError: (text) => process.stderr.write(text),
      })
    }).pipe(Effect.provide(HostBrowserDirectoryLive), Effect.provide(PlatformServicesLive)),
  )
}

export function startBrowserCliIfRequested(argv: readonly string[]) {
  if (argv[0] !== 'browser') return false
  const reportFailure = async (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    process.stderr.write(`openwaggle browser failed: ${message}\n`)
    await flushCliOutput().catch(() => undefined)
    commandProcess.exit(CLI_EXIT.FAILURE)
  }
  try {
    void commandProcess
      .ready()
      .then(async () => {
        const exitCode = await runBrowserCli(argv.slice(1))
        await flushCliOutput()
        commandProcess.exit(exitCode)
      })
      .catch(reportFailure)
  } catch (error) {
    void reportFailure(error)
  }
  return true
}
