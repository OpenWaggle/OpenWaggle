import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { decodeUnknownOrThrow, parseJsonUnknown, Schema } from '@shared/schema'
import type { ActionInvocation } from '@shared/types/action-definitions'
import { utf8ByteLength } from '@shared/utils/utf8-byte-length'
import { desktopShellEnvironmentReady } from '../../desktop-shell-environment-process'
import {
  capturePreparedEnvironment,
  type PreparedEnvironment,
} from '../../domain/prepared-environment'
import { getInteractiveTerminalEnv } from '../../env'
import { runPlatformEffect } from '../../platform/platform-services'
import type { ActionRunWorkspace } from '../../ports/action-run-service'
import { type ActionProcessRunner, resolveActionShell } from './action-process'
import { createPreparationLaunches } from './preparation-launch'
import { createPreparationProcessOwnership } from './preparation-process-ownership'
import {
  preparationCaptureInvocation,
  supportsPreparationCaptureShell,
} from './preparation-shell-capture'
import { resolveActionInvocation } from './task-discovery'

const ENVIRONMENT_BYTES = 512 * 1_024
const PRIVATE_DIRECTORY_MODE = 0o700
const PRIVATE_FILE_MODE = 0o600
/** How much the export's read buffer grows when the file grew after its stat. */
const READ_BUFFER_GROWTH = 2

/** Keeps a byte order mark as text, as Node's `readFile(…, 'utf8')` does. */
const utf8 = new TextDecoder('utf-8', { ignoreBOM: true })

/**
 * Opens without following a final symbolic link. Windows has no such flag, and Node ignored it
 * there before, so it is asked for everywhere else.
 */
function openWithoutFollowing(fs: FileSystem.FileSystem, path: string) {
  return fs.open(path, { flag: 'r', noFollow: process.platform !== 'win32' })
}

function verifyExport(verifiedPath: string) {
  return Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const verification = yield* openWithoutFollowing(fs, verifiedPath)
      if ((yield* verification.stat).type !== 'File') {
        return yield* Effect.fail(new Error('Invalid verification file'))
      }
    }),
  ).pipe(
    Effect.catch(() =>
      Effect.fail(
        new Error(
          'Setup completed without a verified environment export. Review its exit behavior and retry.',
        ),
      ),
    ),
  )
}

/** The export's text: at most ENVIRONMENT_BYTES of a regular file, read through one handle. */
function readExport(path: string) {
  return Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const handle = yield* openWithoutFollowing(fs, path)
      const identity = yield* handle.stat
      if (identity.type !== 'File' || Number(identity.size) > ENVIRONMENT_BYTES) {
        return yield* Effect.fail(
          new Error('The setup environment export is invalid or too large.'),
        )
      }
      // Sized from the stat and grown up to one byte past the bound, so a file that grew since
      // is still read whole, or reads as too large.
      let buffer = new Uint8Array(Number(identity.size) + 1)
      let bytesRead = 0
      while (true) {
        if (bytesRead === buffer.length) {
          if (buffer.length > ENVIRONMENT_BYTES) break
          const grown = new Uint8Array(
            Math.min(buffer.length * READ_BUFFER_GROWTH, ENVIRONMENT_BYTES + 1),
          )
          grown.set(buffer)
          buffer = grown
        }
        const read = yield* handle.read(buffer.subarray(bytesRead), {
          position: BigInt(bytesRead),
        })
        if (read === 0) break
        bytesRead += read
      }
      return utf8.decode(buffer.subarray(0, bytesRead))
    }),
  )
}

async function readCapturedEnvironment(
  path: string,
  format: 'json' | 'nul',
  verifiedPath?: string,
) {
  const source = await runPlatformEffect(
    (verifiedPath ? verifyExport(verifiedPath) : Effect.void).pipe(
      Effect.andThen(readExport(path)),
    ),
  )
  if (!source) {
    throw new Error(
      'Setup completed without an environment export. Review its exit behavior and retry.',
    )
  }
  if (utf8ByteLength(source) > ENVIRONMENT_BYTES) {
    throw new Error('The setup environment export is too large.')
  }
  if (format === 'json') {
    return decodeUnknownOrThrow(
      Schema.Record(Schema.String, Schema.String),
      parseJsonUnknown(source),
    )
  }
  const environment: Record<string, string> = {}
  for (const entry of source.split('\0')) {
    const separator = entry.indexOf('=')
    if (separator > 0) environment[entry.slice(0, separator)] = entry.slice(separator + 1)
  }
  return environment
}

/** A private folder for one capture under `directory`, holding the empty export file. */
function makeCaptureFolder(directory: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    yield* fs.makeDirectory(directory, { recursive: true, mode: PRIVATE_DIRECTORY_MODE })
    const temporary = yield* fs.makeTempDirectory({ directory, prefix: 'preparation-' })
    const destination = path.join(temporary, 'environment')
    yield* fs.writeFileString(destination, '', { flag: 'wx', mode: PRIVATE_FILE_MODE })
    return { temporary, destination }
  })
}

/** `fields` with the caller's abort signal, when it has one. */
function withAbortSignal<T extends object>(fields: T, signal: AbortSignal | undefined) {
  return signal === undefined ? fields : { ...fields, signal }
}

export function createPreparationExecutor(
  runner: ActionProcessRunner,
  directory: string,
  appVersion: string,
) {
  const ownership = createPreparationProcessOwnership()
  const launches = createPreparationLaunches(runner, ownership)
  let shuttingDown = false
  const execute = async (input: {
    readonly workspace: ActionRunWorkspace
    readonly invocation: ActionInvocation
    readonly environment: PreparedEnvironment
    readonly captureEnvironment: boolean
    readonly signal?: AbortSignal
    readonly onOutput: (chunk: string) => void
  }) => {
    if (shuttingDown) throw new Error('The Session Host is stopping.')
    // The baseline is the user's login-shell environment, never the launch-time one.
    await desktopShellEnvironmentReady()
    const baseline = getInteractiveTerminalEnv(appVersion, {})
    const resolved = await resolveActionInvocation(input.workspace.workspacePath, input.invocation)
    const environment = {
      ...input.environment,
      OPENWAGGLE_PROJECT_ROOT: input.workspace.projectPath,
      OPENWAGGLE_WORKTREE_PATH: input.workspace.workspacePath,
    }
    await runner.validate(resolved, environment)
    const { temporary, destination } = await runPlatformEffect(makeCaptureFolder(directory))
    try {
      const effectiveEnvironment = getInteractiveTerminalEnv(appVersion, environment)
      const capture = input.captureEnvironment
        ? await preparationCaptureInvocation(
            resolved,
            destination,
            await resolveActionShell(
              effectiveEnvironment,
              resolved.cwd,
              supportsPreparationCaptureShell,
            ),
            effectiveEnvironment,
          )
        : null
      const invocation = capture?.invocation ?? resolved
      if (shuttingDown) throw new Error('The Session Host is stopping.')
      input.signal?.throwIfAborted()
      const child = await launches.start(
        withAbortSignal({ invocation, environment, onOutput: input.onOutput }, input.signal),
      )
      let exitCode: number | null
      const stop = () => {
        void ownership.stop(child)
      }
      input.signal?.addEventListener('abort', stop, { once: true })
      try {
        if (shuttingDown || input.signal?.aborted) await ownership.stop(child)
        exitCode = (await child.closed).exitCode
      } finally {
        await ownership.stop(child)
        input.signal?.removeEventListener('abort', stop)
      }
      input.signal?.throwIfAborted()
      if (exitCode !== 0 || !capture) return { exitCode, environment: input.environment }
      const exported = await readCapturedEnvironment(
        destination,
        capture.format,
        capture.verifiedPath,
      )
      const changes = capturePreparedEnvironment(
        baseline,
        input.environment,
        exported,
        process.platform === 'win32',
      )
      return { exitCode, environment: changes }
    } finally {
      await runPlatformEffect(
        FileSystem.FileSystem.use((fs) => fs.remove(temporary, { recursive: true, force: true })),
      )
    }
  }
  return Object.assign(execute, {
    shutdown: async () => {
      shuttingDown = true
      await launches.shutdown()
      await ownership.stopAll()
    },
  })
}
