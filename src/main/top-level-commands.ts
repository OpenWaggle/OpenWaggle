import { match } from '@diegogbrisa/ts-match'
import { writeWritableChunk } from './cli-stdout'
import { exitAfterOutput } from './cli-output-exit'
import { commandProcess } from './host-shell/command-process'
import { SESSION_CLI_EXIT } from './session-cli-exit-status'
import type { TopLevelCliCommand } from './top-level-cli-route'

/** `openwaggle run`, `status` and `host`, in whichever process runs the command. */
function runTopLevelCommand(command: TopLevelCliCommand, argv: readonly string[]) {
  return match(command)
    .with('run', async () => (await import('./run-cli')).runRunCli(argv))
    .with('status', async () => (await import('./status-cli')).runStatusCli(argv))
    .with('host', async () => (await import('./host-cli')).runHostCli(argv))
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
