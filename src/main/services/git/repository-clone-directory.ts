import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { realPathAsStored } from '../../adapters/filesystem/real-path-as-stored'
import { createLogger } from '../../logger'
import { isPlatformFailure } from '../../platform/platform-file-errors'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'

/*
 * Destination path canonicalization, in-flight clone exclusion, and atomic directory ownership
 * for repository clones (#702 story 69).
 */

const logger = createLogger('repository-clone-directory')

const activeClonePaths = new Set<string>()

/** Whether a clone is currently running for canonical destination key `pathKey`. */
export function isClonePathActive(pathKey: string) {
  return activeClonePaths.has(pathKey)
}

/** Atomically reserves `pathKey` for an in-flight clone; false when already active. */
export function claimActiveClonePath(pathKey: string) {
  if (activeClonePaths.has(pathKey)) return false
  activeClonePaths.add(pathKey)
  return true
}

/** Releases an in-flight clone reservation for `pathKey`. */
export function releaseActiveClonePath(pathKey: string) {
  activeClonePaths.delete(pathKey)
}

/** Identity of a fresh destination directory atomically created by a clone call. */
export interface OwnedCloneDirectory {
  readonly fullPath: string
  readonly dev: bigint
  readonly ino: bigint | null
}

export type ClaimCloneDirectoryResult =
  | { readonly ok: true; readonly directory: OwnedCloneDirectory }
  | {
      readonly ok: false
      readonly reason: 'already-exists' | 'unwritable'
      readonly message: string
    }

/**
 * Canonical key for an in-flight destination path: resolves `fullPath` itself when it already
 * exists (falling back to `realPath(parent)/name` when missing) and folds case on macOS/Windows
 * so `Widgets` and `widgets` collide on case-insensitive filesystems.
 */
export async function canonicalClonePathKey(fullPath: string) {
  const path = platformPath()
  const resolvedTarget = await runPlatformEffect(realPathAsStored(fullPath)).catch(() => null)
  const canonical =
    resolvedTarget ??
    path.join(
      await runPlatformEffect(realPathAsStored(path.dirname(fullPath))).catch(() =>
        path.dirname(fullPath),
      ),
      path.basename(fullPath),
    )
  return process.platform === 'win32' || process.platform === 'darwin'
    ? canonical.toLowerCase()
    : canonical
}

/**
 * Atomically creates `fullPath` (non-recursively) and records its `lstat` directory identity so
 * cleanup can never remove a pre-existing directory or a swapped symlink.
 */
export function claimCloneDirectory(fullPath: string) {
  return runPlatformEffect(
    FileSystem.FileSystem.use((fs) =>
      fs.makeDirectory(fullPath, { recursive: false }).pipe(
        Effect.andThen(fs.lstat(fullPath)),
        Effect.map((info) => {
          if (info.type !== 'Directory') {
            const failed: ClaimCloneDirectoryResult = {
              ok: false,
              reason: 'already-exists',
              message:
                'This path already exists and is not a folder. Choose another folder or name.',
            }
            return failed
          }
          const ino = info.ino._tag === 'Some' ? info.ino.value : null
          const claimed: ClaimCloneDirectoryResult = {
            ok: true,
            directory: { fullPath, dev: info.dev, ino },
          }
          return claimed
        }),
        Effect.catch((error) => {
          if (isPlatformFailure(error, 'AlreadyExists')) {
            const exists: ClaimCloneDirectoryResult = {
              ok: false,
              reason: 'already-exists',
              message: 'This folder already exists. Choose another folder or name.',
            }
            return Effect.succeed(exists)
          }
          const unwritable: ClaimCloneDirectoryResult = {
            ok: false,
            reason: 'unwritable',
            message:
              'OpenWaggle could not create the destination folder. Check permissions and try again.',
          }
          return Effect.succeed(unwritable)
        }),
      ),
    ),
  )
}

/** Removes `owned.fullPath` ONLY when `lstat` confirms it is still the exact non-symlink directory created by this call. */
export async function removeOwnedCloneDirectory(owned: OwnedCloneDirectory) {
  await runPlatformEffect(
    FileSystem.FileSystem.use((fs) =>
      fs.lstat(owned.fullPath).pipe(
        Effect.flatMap((info) => {
          const ino = info.ino._tag === 'Some' ? info.ino.value : null
          const sameIdentity =
            info.type === 'Directory' &&
            info.dev === owned.dev &&
            owned.ino !== null &&
            ino === owned.ino
          if (!sameIdentity) {
            logger.warn('Refused to clean up clone destination whose directory identity changed', {
              fullPath: owned.fullPath,
              type: info.type,
            })
            return Effect.void
          }
          return fs.remove(owned.fullPath, { recursive: true, force: true })
        }),
        Effect.catch((error) =>
          isPlatformFailure(error, 'NotFound')
            ? Effect.void
            : Effect.sync(() => {
                logger.warn('Could not clean up partial clone directory', {
                  fullPath: owned.fullPath,
                  error: String(error),
                })
              }),
        ),
      ),
    ),
  )
}
