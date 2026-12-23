import { matchBy } from '@openwaggle/ts-match'
import { nodeTopLevelCliEnvironment } from './boot/top-level-cli-environment'
import { exitAfterOutput, writeOutputAndExit, ignoreCliOutputStreamErrors } from './cli-output-exit'
import { writeCliStdout, writeWritableChunk } from './cli-stdout'
import { startCommandCliIfRequested, startTopLevelCommand } from './command-cli-entry'
import { appLifecycle } from './host-shell/app-lifecycle'
import { commandProcess } from './host-shell/command-process'
import { SESSION_CLI_EXIT } from './session-cli-exit-status'
import { standaloneCliUsage } from './standalone-cli-usage'
import { topLevelCliAnswer } from './top-level-cli-answer'
import { routeTopLevelCli, type TopLevelCliEnvironment } from './top-level-cli-route'

/** What a desktop route answers on a build that has no desktop app. */
export const NO_DESKTOP_APP_MESSAGE =
  'This OpenWaggle has no desktop app: it is the Session Host for servers. Connect to it from the desktop app on another computer.\n'

/** stderr can be a closed pipe too; that must not become an uncaught stream error. */
function writeStderr(text: string) {
  return writeWritableChunk(process.stderr, text)
}

function writeAndExit(write: () => Promise<void> | void, exitCode: number) {
  writeOutputAndExit({
    write,
    exitCode,
    writeStderr,
    exit: (code) => commandProcess.exit(code),
  })
}

/**
 * `openwaggle update` of the standalone build (ADR 0095), loaded with `import()` like the other
 * server CLI commands, but from its own module rather than `server-cli-api.ts`: that one is in the
 * desktop app's `index.js` too, which would then carry an updater it never runs. The desktop app's
 * updater is not in this build.
 */
function startStandaloneUpdate(argv: readonly string[]) {
  const exit = (code: number) => commandProcess.exit(code)
  void commandProcess
    .ready()
    .then(async () => {
      const { runStandaloneUpdateCli } = await import('./adapters/server-cli/standalone-update-cli')
      return runStandaloneUpdateCli(argv)
    })
    .then((exitCode) => exitAfterOutput(exitCode, exit))
    .catch(async (error: unknown) => {
      await writeStderr(`error: ${error instanceof Error ? error.message : String(error)}\n`).catch(
        () => undefined,
      )
      await exitAfterOutput(SESSION_CLI_EXIT.FAILURE, exit)
    })
}

/**
 * Routes one invocation of the standalone build's `openwaggle` (ADR 0095), as the desktop app's
 * binary routes its own (`top-level-cli-entry.ts`), with what a server has: every command group
 * but the desktop app's own, and no window to open. `host run` never reaches here: the boot entry
 * runs the Host for it (`boot/node-entry-invocation.ts`).
 */
export function startNodeCommand(
  argv: readonly string[],
  environment: TopLevelCliEnvironment = nodeTopLevelCliEnvironment(appLifecycle.isPackaged()),
) {
  ignoreCliOutputStreamErrors()
  const route = routeTopLevelCli(argv, environment)
  matchBy(route, 'kind')
    .with('gui', 'open-project', 'open-session-link', () => {
      writeAndExit(() => writeStderr(NO_DESKTOP_APP_MESSAGE), SESSION_CLI_EXIT.USAGE)
    })
    .with('help', 'version', 'usage-error', (route) => {
      const answer = topLevelCliAnswer(route, appLifecycle.version(), standaloneCliUsage)
      if (!answer) return
      writeAndExit(
        () => (answer.stream === 'stdout' ? writeCliStdout(answer.text) : writeStderr(answer.text)),
        answer.exitCode,
      )
    })
    .with('command', (route) => startTopLevelCommand(route.command, route.argv))
    .with('delegate', (route) => {
      // `help update` and `update --help` too: the standalone build's own help answers them.
      if (route.argv[0] === 'update') {
        startStandaloneUpdate(route.argv.slice(1))
        return
      }
      if (startCommandCliIfRequested(route.argv)) return
      writeAndExit(
        () => writeStderr(`openwaggle: unknown command '${route.argv[0] ?? ''}'.\n`),
        SESSION_CLI_EXIT.USAGE,
      )
    })
    .exhaustive()
}
