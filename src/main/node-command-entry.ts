import { matchBy } from '@diegogbrisa/ts-match'
import { nodeTopLevelCliEnvironment } from './boot/top-level-cli-environment'
import { writeOutputAndExit, ignoreCliOutputStreamErrors } from './cli-output-exit'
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

/** What `openwaggle update` answers until the standalone build updates itself (ADR 0095). */
export const STANDALONE_UPDATE_MESSAGE =
  'openwaggle update is not available in this build yet. Run the install script again to install a newer version.\n'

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
      // `help update` and `update --help` too: the help would describe the desktop app's updater.
      if (route.argv[0] === 'update') {
        writeAndExit(() => writeStderr(STANDALONE_UPDATE_MESSAGE), SESSION_CLI_EXIT.USAGE)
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
