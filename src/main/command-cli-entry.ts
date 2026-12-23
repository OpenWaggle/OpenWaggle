import { match } from '@diegogbrisa/ts-match'
import { startAccessCliIfRequested } from './access-cli-entry'
import { startAgentsCliIfRequested } from './agents-cli-entry'
import { startBrowserCliIfRequested } from './browser-cli-entry'
import { exitAfterOutput } from './cli-output-exit'
import { writeWritableChunk } from './cli-stdout'
import { startExtensionsCliIfRequested } from './extensions-cli-entry'
import { commandProcess } from './host-shell/command-process'
import { startMcpCliIfRequested } from './mcp-cli-entry'
import { startRecoveryCliIfRequested } from './recovery-cli-entry'
import { startSchedulesCliIfRequested } from './schedules-cli-entry'
import { SESSION_CLI_EXIT } from './session-cli-exit-status'
import { startHiveCliIfRequested } from './sessions-cli-entry'
import type { TopLevelCliCommand } from './top-level-cli-route'

/**
 * The command groups every build runs: the desktop app's binary (`app-cli-entry.ts`, which adds
 * its own) and the standalone build's Node entry (`node-command-entry.ts`, ADR 0095). The
 * top-level commands below run in both too.
 */
export function startCommandCliIfRequested(argv: readonly string[]) {
  return (
    startAccessCliIfRequested(argv) ||
    startHiveCliIfRequested(argv) ||
    startSchedulesCliIfRequested(argv) ||
    startAgentsCliIfRequested(argv) ||
    startRecoveryCliIfRequested(argv) ||
    startBrowserCliIfRequested(argv) ||
    startMcpCliIfRequested(argv) ||
    startExtensionsCliIfRequested(argv)
  )
}

/** `openwaggle run`, `status`, `host`, `setup`, `uninstall`, and `providers`. */
function runTopLevelCommand(command: TopLevelCliCommand, argv: readonly string[]) {
  return match(command)
    .with('run', async () => (await import('./run-cli')).runRunCli(argv))
    .with('status', async () => (await import('./status-cli')).runStatusCli(argv))
    .with('host', async () => (await import('./host-cli')).runHostCli(argv))
    .with('setup', async () =>
      (await (await import('./adapters/server-cli/server-cli-module')).loadServerCli()).runSetupCli(
        argv,
      ),
    )
    .with('uninstall', async () =>
      (
        await (await import('./adapters/server-cli/server-cli-module')).loadServerCli()
      ).runUninstallCli(argv),
    )
    .with('providers', async () =>
      (
        await (await import('./adapters/server-cli/server-cli-module')).loadServerCli()
      ).runProvidersCli(argv),
    )
    .exhaustive()
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function exitProcess(exitCode: number) {
  commandProcess.exit(exitCode)
}

/** Runs a top-level command once its process is ready, and exits with its code. */
export function startTopLevelCommand(command: TopLevelCliCommand, argv: readonly string[]) {
  const fail = async (error: unknown) => {
    await writeWritableChunk(process.stderr, `error: ${errorMessage(error)}\n`).catch(
      () => undefined,
    )
    await exitAfterOutput(SESSION_CLI_EXIT.FAILURE, exitProcess)
  }
  void commandProcess
    .ready()
    .then(() => runTopLevelCommand(command, argv))
    .then((exitCode) => exitAfterOutput(exitCode, exitProcess))
    .catch(fail)
}
