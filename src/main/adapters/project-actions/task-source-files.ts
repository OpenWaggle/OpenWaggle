import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { decodeUnknownOrThrow } from '@shared/schema'
import { actionRelativePathSchema } from '@shared/schemas/action-definitions'
import { ACTION_DEFINITION_LIMITS } from '@shared/types/action-definitions'
import { runPlatformEffect } from '../../platform/platform-services'
import { realPathAsStored } from '../filesystem/real-path-as-stored'
import { isPlatformFailure } from '../../platform/platform-file-errors'

/** Keeps a byte order mark as text, as Node's `Buffer#toString` does. */
const utf8 = new TextDecoder('utf-8', { ignoreBOM: true })

function actionPath(workspace: string, directory: string) {
  return Effect.gen(function* () {
    const path = yield* Path.Path
    // Both in the case the file system stores, so a link spelled in another case stays inside.
    const root = yield* realPathAsStored(workspace)
    const resolved = path.resolve(root, directory)
    // The workspace itself (`.`, the usual action folder) is already resolved.
    const target = resolved === root ? root : yield* realPathAsStored(resolved)
    const relativePath = path.relative(root, target)
    if (
      relativePath === '..' ||
      relativePath.startsWith('../') ||
      relativePath.startsWith('..\\') ||
      path.isAbsolute(relativePath)
    ) {
      return yield* Effect.fail(new Error(`Action path escapes the workspace: ${directory}`))
    }
    return target
  })
}

/** {@link resolveActionPath} as an Effect, for callers that check several paths in one run. */
export function actionPathWithin(workspace: string, directory: string) {
  return Effect.try({
    try: () => decodeUnknownOrThrow(actionRelativePathSchema, directory),
    catch: (error) => error,
  }).pipe(Effect.andThen(actionPath(workspace, directory)))
}

export async function resolveActionPath(workspace: string, directory: string) {
  decodeUnknownOrThrow(actionRelativePathSchema, directory)
  return runPlatformEffect(actionPath(workspace, directory))
}

export async function resolveActionDirectory(workspace: string, directory: string) {
  decodeUnknownOrThrow(actionRelativePathSchema, directory)
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const target = yield* actionPath(workspace, directory)
      if ((yield* fs.stat(target)).type !== 'Directory') {
        return yield* Effect.fail(
          new Error(`Action working directory is not a directory: ${directory}`),
        )
      }
      return target
    }),
  )
}

/**
 * Whether each folder from `workspace` down through `segments` is a real folder, not a link or a
 * file, checked in order; a missing one answers false.
 */
export function isFolderChain(workspace: string, segments: readonly string[]) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      for (let depth = 1; depth <= segments.length; depth += 1) {
        const type = yield* fs.lstat(path.resolve(workspace, ...segments.slice(0, depth))).pipe(
          Effect.map((metadata) => metadata.type),
          Effect.catchIf(
            (error) => isPlatformFailure(error, 'NotFound'),
            () => Effect.succeed(null),
          ),
        )
        if (type !== 'Directory') return false
      }
      return true
    }),
  )
}

/** At most the discovery limit of a regular file, read through one open handle. */
function readBoundedSource(path: string, source: string) {
  return Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const handle = yield* fs.open(path, { flag: 'r' })
      const metadata = yield* handle.stat
      if (metadata.type !== 'File') {
        return yield* Effect.fail(new Error(`${source} is not a regular file.`))
      }
      if (Number(metadata.size) > ACTION_DEFINITION_LIMITS.FILE_BYTES) {
        return yield* Effect.fail(new Error(`${source} exceeds the task discovery size limit.`))
      }
      const buffer = new Uint8Array(ACTION_DEFINITION_LIMITS.FILE_BYTES + 1)
      let bytesRead = 0
      while (bytesRead < buffer.length) {
        const read = yield* handle.read(buffer.subarray(bytesRead), {
          position: BigInt(bytesRead),
        })
        if (read === 0) break
        bytesRead += read
      }
      if (bytesRead > ACTION_DEFINITION_LIMITS.FILE_BYTES) {
        return yield* Effect.fail(new Error(`${source} exceeds the task discovery size limit.`))
      }
      return utf8.decode(buffer.subarray(0, bytesRead))
    }),
  )
}

/** A task source's text, or null when it is missing; an Effect for callers that check first. */
export function taskSource(workspace: string, source: string) {
  return Effect.sync(() => decodeUnknownOrThrow(actionRelativePathSchema, source)).pipe(
    Effect.andThen(actionPath(workspace, source)),
    Effect.catchIf(
      (error) => isPlatformFailure(error, 'NotFound'),
      () => Effect.succeed(null),
    ),
    Effect.flatMap((path) =>
      path === null ? Effect.succeed(null) : readBoundedSource(path, source),
    ),
  )
}

/** No subprocesses, module imports or dependency installs during discovery. */
export function readTaskSource(workspace: string, source: string) {
  return runPlatformEffect(taskSource(workspace, source))
}
