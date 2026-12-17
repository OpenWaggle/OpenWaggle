/**
 * A child process spawner that starts nothing, for tests of code that spawns through the platform
 * services (ADR 0089). It records each command and answers the exit status the test gives, and it
 * is installed beside Node's other platform services; `restore` puts Node's spawner back.
 */
import * as Effect from 'effect/Effect'
import * as Context from 'effect/Context'
import type * as ChildProcess from 'effect/process/ChildProcess'
import {
  ChildProcessSpawner,
  ExitCode,
  type ExitStatus,
  make as makeSpawner,
} from 'effect/process/ChildProcessSpawner'
import { installPlatformServices } from '../platform/platform-services'
import { fakeChildHandle } from './platform-doubles'
import { nodePlatformServices, restoreNodePlatformServices } from './platform-file-system'

const FAKE_PROCESS_ID = 4_242

export interface SpawnedCommand {
  readonly command: string
  readonly args: readonly string[]
  readonly options: ChildProcess.CommandOptions
}

function spawnedCommand(command: ChildProcess.Command) {
  if (command._tag !== 'StandardCommand') {
    throw new Error('The fake spawner runs single commands, not pipelines.')
  }
  const spawned: SpawnedCommand = {
    command: command.command,
    args: command.args.map((word) => (typeof word === 'string' ? word : '<redacted>')),
    options: command.options,
  }
  return spawned
}

export function installFakeChildProcessSpawner(
  exitStatus: (command: SpawnedCommand) => ExitStatus = () => ({
    _tag: 'Exited',
    code: ExitCode(0),
  }),
) {
  const spawned: SpawnedCommand[] = []
  const spawner = makeSpawner((command) =>
    Effect.sync(() => {
      const recorded = spawnedCommand(command)
      spawned.push(recorded)
      return fakeChildHandle({ pid: FAKE_PROCESS_ID, status: exitStatus(recorded) })
    }),
  )
  installPlatformServices(Context.add(nodePlatformServices(), ChildProcessSpawner, spawner))
  return { spawned, restore: restoreNodePlatformServices }
}
