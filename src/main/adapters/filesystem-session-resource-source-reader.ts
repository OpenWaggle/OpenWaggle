import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import { MAX_CAPTURED_IMAGE_BYTES } from '../domain/session-resource-image'
import type { ReadSessionResourceSourceInput } from '../ports/session-resource-store'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { realPathAsStored } from './filesystem/real-path-as-stored'
import { openGuardedFile, type ProtectedFileHandle } from './protected-files/protected-files'

const SOURCE_READ_SENTINEL_BYTES = 1

function isWithinRoot(root: string, candidate: string) {
  const path = platformPath()
  const relative = path.relative(root, candidate)
  return relative.length > 0 && !relative.startsWith(`..${path.sep}`) && relative !== '..'
}

/** A Promise step as an effect that fails with what the Promise rejected with. */
function attempt<A>(step: () => Promise<A>) {
  return Effect.tryPromise({ try: step, catch: (cause) => cause })
}

async function readBounded(handle: ProtectedFileHandle, size: number) {
  const bytes = Buffer.allocUnsafe(size + SOURCE_READ_SENTINEL_BYTES)
  let offset = 0
  while (offset < bytes.byteLength) {
    const bytesRead = await handle.read(bytes, offset, bytes.byteLength - offset, offset)
    if (bytesRead === 0) break
    offset += bytesRead
  }
  return bytes.subarray(0, offset)
}

/**
 * Reads the opened source once it is proved to be the regular file the source path leads to now,
 * inside an authorized root.
 */
function readAuthorizedSource(
  input: ReadSessionResourceSourceInput,
  roots: readonly (string | null)[],
  handle: ProtectedFileHandle,
) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const [sourcePath, status, identity] = yield* Effect.all(
      [
        realPathAsStored(input.sourcePath),
        attempt(() => handle.status()),
        attempt(() => handle.exactIdentity()),
      ],
      { concurrency: 'unbounded' },
    )
    if (!roots.some((root) => root !== null && isWithinRoot(root, sourcePath))) {
      return yield* Effect.fail(
        new Error('Session resource source is outside the authorized roots.'),
      )
    }
    const canonical = yield* fs.stat(sourcePath)
    if (canonical.dev !== identity.device || !Option.contains(canonical.ino, identity.inode)) {
      return yield* Effect.fail(
        new Error('Session resource source changed while it was being authorized.'),
      )
    }
    if (status.kind !== 'file' || status.size <= 0 || status.size > input.maxSizeBytes) {
      return yield* Effect.fail(new Error('Session resource source is not a bounded regular file.'))
    }
    const bytes = yield* attempt(() => readBounded(handle, status.size))
    if (bytes.byteLength <= 0 || bytes.byteLength > input.maxSizeBytes) {
      return yield* Effect.fail(new Error('Session resource source exceeds its allowed size.'))
    }
    return bytes
  })
}

/**
 * The bytes of a regular file inside one of the allowed roots, at most `maxSizeBytes`. The source
 * may be reached through links; it is opened at its real path without following a link there and
 * without blocking on a FIFO, then proved to be the file its path resolves to after the open.
 */
export function readBoundedSessionResourceSource(input: ReadSessionResourceSourceInput) {
  return runPlatformEffect(
    Effect.gen(function* () {
      if (
        input.allowedRoots.length === 0 ||
        !Number.isSafeInteger(input.maxSizeBytes) ||
        input.maxSizeBytes <= 0 ||
        input.maxSizeBytes > MAX_CAPTURED_IMAGE_BYTES
      ) {
        return yield* Effect.fail(new Error('Session resource source read limits are invalid.'))
      }
      // Resolving a root never fails, so resolving the source decides whether this fails.
      const [roots, openedPath] = yield* Effect.all(
        [
          Effect.forEach(
            input.allowedRoots,
            (root) => realPathAsStored(root).pipe(Effect.orElseSucceed(() => null)),
            { concurrency: 'unbounded' },
          ),
          realPathAsStored(input.sourcePath),
        ],
        { concurrency: 'unbounded' },
      )
      return yield* Effect.acquireUseRelease(
        attempt(() => openGuardedFile(openedPath)),
        (handle) => readAuthorizedSource(input, roots, handle),
        (handle) => Effect.promise(() => handle.close().catch(() => undefined)),
      )
    }),
  )
}
