import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import type { PlatformError } from 'effect/PlatformError'
import { isNotFound } from '../../platform/platform-file-errors'

/** Whether something is at `path`; any failure to tell reads as nothing there. */
export function pathExists(path: string) {
  return FileSystem.FileSystem.use((fs) => fs.exists(path)).pipe(Effect.orElseSucceed(() => false))
}

/** `effect`, with a missing path read as `fallback`; any other failure stays a failure. */
export function orWhenNotFound<A, B, R>(
  effect: Effect.Effect<A, PlatformError, R>,
  fallback: () => B,
) {
  return effect.pipe(
    Effect.catch((error) => (isNotFound(error) ? Effect.succeed(fallback()) : Effect.fail(error))),
  )
}

const NOTHING_READ = new Uint8Array()

/**
 * At most `byteCount` bytes of a file from `offset`, in one read: fewer only when the file ends
 * sooner.
 */
export function readFileBytes(file: string, byteCount: number, offset = 0) {
  return Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const handle = yield* fs.open(file, { flag: 'r' })
      const read = yield* handle.readAlloc(byteCount, { position: BigInt(offset) })
      return Option.getOrElse(read, () => NOTHING_READ)
    }),
  )
}
