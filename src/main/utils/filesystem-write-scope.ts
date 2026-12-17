import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { realPathAsStored } from '../adapters/filesystem/real-path-as-stored'
import { runPlatformEffect } from '../platform/platform-services'
import { isNotFound } from '../platform/platform-file-errors'

function nearestExistingDirectory(candidate: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    let current = path.resolve(candidate)
    while (true) {
      const found = yield* realPathAsStored(current).pipe(
        Effect.flatMap((resolved) =>
          fs
            .stat(resolved)
            .pipe(
              Effect.map((info) =>
                info.type === 'Directory'
                  ? { lexicalPath: current, canonicalPath: resolved }
                  : { lexicalPath: path.dirname(current), canonicalPath: path.dirname(resolved) },
              ),
            ),
        ),
        Effect.map((directory) => ({ directory, missing: null })),
        Effect.catch((error) =>
          isNotFound(error)
            ? Effect.succeed({ directory: null, missing: error })
            : Effect.fail(error),
        ),
      )
      if (found.directory !== null) return found.directory
      const parent = path.dirname(current)
      if (parent === current) {
        return yield* Effect.fail(
          new Error(`No existing ancestor was found for ${candidate}.`, { cause: found.missing }),
        )
      }
      current = parent
    }
  })
}

function pathInside(path: Path.Path, root: string, candidate: string) {
  const relative = path.relative(root, candidate)
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

/** A destination outside every granted root, which callers may report as their own refusal. */
export class FilesystemWriteScopeError extends Error {
  constructor() {
    super('The export destination is outside the granted filesystem scope.')
    this.name = 'FilesystemWriteScopeError'
  }
}

export function assertFilesystemWriteScope(input: {
  readonly roots: readonly string[]
  readonly destinationPath: string
}) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const path = yield* Path.Path
      const destination = path.resolve(input.destinationPath)
      const destinationAncestor = yield* nearestExistingDirectory(path.dirname(destination))
      for (const root of input.roots) {
        const absoluteRoot = path.resolve(root)
        if (!pathInside(path, absoluteRoot, destination)) continue
        // Both real paths in the letter case the volume stores, as callers keep and compare the
        // root and destination answered here; a link spelled in another case still lands inside.
        const realRoot = yield* realPathAsStored(absoluteRoot)
        if (!pathInside(path, realRoot, destinationAncestor.canonicalPath)) continue
        const unresolved = path.relative(destinationAncestor.lexicalPath, destination)
        return {
          rootPath: realRoot,
          destinationPath: path.resolve(destinationAncestor.canonicalPath, unresolved),
        }
      }
      return yield* Effect.fail(new FilesystemWriteScopeError())
    }),
  )
}
