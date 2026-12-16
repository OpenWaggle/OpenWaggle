import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { realPathAsStored } from '../adapters/filesystem/real-path-as-stored'
import { runPlatformEffect } from '../platform/platform-services'

const CANONICAL_DIRECTORY_CONCURRENCY = 8

/**
 * A granted root's canonical path, spelled in the letter case the file system stores, as the
 * system's realpath gives the attachment reads it is compared with.
 */
function canonicalDirectory(root: string, label: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const canonical = yield* realPathAsStored(path.resolve(root))
    const stats = yield* fs.stat(canonical)
    if (stats.type !== 'Directory') {
      return yield* Effect.fail(new Error(`${label} must be a directory: ${root}`))
    }
    return canonical
  })
}

/** Every root through `operation`, a few at a time; the first failure stops the rest. */
function mapCanonicalDirectoryRoots<E>(
  roots: readonly string[],
  operation: (root: string) => Effect.Effect<string, E, FileSystem.FileSystem | Path.Path>,
) {
  return runPlatformEffect(
    Effect.forEach([...new Set(roots)], operation, {
      concurrency: CANONICAL_DIRECTORY_CONCURRENCY,
    }).pipe(Effect.map((canonical) => [...new Set(canonical)].sort())),
  )
}

export function canonicalizeExistingDirectoryRoots(roots: readonly string[], label: string) {
  return mapCanonicalDirectoryRoots(roots, (root) => canonicalDirectory(root, label))
}

export function assertCanonicalDirectoryRoots(roots: readonly string[], label: string) {
  return mapCanonicalDirectoryRoots(roots, (root) =>
    Effect.gen(function* () {
      const path = yield* Path.Path
      const absolute = path.resolve(root)
      const resolved = yield* canonicalDirectory(absolute, label)
      if (resolved !== absolute) {
        return yield* Effect.fail(new Error(`${label} changed after it was granted: ${root}`))
      }
      return resolved
    }),
  )
}
