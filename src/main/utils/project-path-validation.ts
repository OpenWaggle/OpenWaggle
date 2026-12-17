import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { realPathAsStored } from '../adapters/filesystem/real-path-as-stored'
import { platformPath, runPlatformEffect } from '../platform/platform-services'

export function isPathInsideDirectory(parentPath: string, childPath: string) {
  const path = platformPath()
  const relativePath = path.relative(parentPath, childPath)
  return relativePath === '' || (!relativePath.startsWith('..') && !path.isAbsolute(relativePath))
}

/**
 * The real path of `projectPath`, which must be a directory. It is the project's identity, so it
 * is spelled in the letter case the file system stores, whatever case it was given in.
 */
function realDirectory(projectPath: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const realProjectPath = yield* realPathAsStored(projectPath)
    const stats = yield* fs.stat(realProjectPath)
    if (stats.type !== 'Directory') {
      return yield* Effect.fail(new Error('Project path must be a directory.'))
    }
    return realProjectPath
  })
}

export function validateProjectPath(projectPath: string | null | undefined) {
  return Effect.gen(function* () {
    if (projectPath == null) {
      return undefined
    }

    const normalized = projectPath.trim()
    if (!normalized) {
      return undefined
    }

    if (!platformPath().isAbsolute(normalized)) {
      return yield* Effect.fail(new Error('Project path must be absolute.'))
    }

    // Run on the installed services, so callers keep an Effect that needs none. A missing folder
    // fails with the system's error, whose `code` callers read (`whenFolderMissing`).
    return yield* Effect.tryPromise({
      try: () => runPlatformEffect(realDirectory(normalized)),
      catch: (error) => (error instanceof Error ? error : new Error(String(error))),
    })
  })
}

export function validateRequiredProjectPath(projectPath: string | null | undefined) {
  return Effect.gen(function* () {
    const validated = yield* validateProjectPath(projectPath)
    if (!validated) {
      return yield* Effect.fail(new Error('Project path is required.'))
    }
    return validated
  })
}

export function validateAuthorizedProjectPath(
  projectPath: string | null | undefined,
  authorizedProjectPaths: readonly (string | null | undefined)[],
) {
  return Effect.gen(function* () {
    const validatedProjectPath = yield* validateRequiredProjectPath(projectPath)
    const path = platformPath()
    const exactMatch = authorizedProjectPaths.some((candidate) => {
      const normalized = candidate?.trim()
      return normalized
        ? path.isAbsolute(normalized) && path.resolve(normalized) === validatedProjectPath
        : false
    })
    if (exactMatch) return validatedProjectPath
    const authorizedRealPaths = yield* Effect.all(
      authorizedProjectPaths.map((candidate) =>
        validateProjectPath(candidate).pipe(Effect.catch(() => Effect.succeed(undefined))),
      ),
      { concurrency: 'unbounded' },
    )
    if (authorizedRealPaths.includes(validatedProjectPath)) {
      return validatedProjectPath
    }
    return yield* Effect.fail(new Error('Project path is not authorized for workspace access.'))
  })
}
