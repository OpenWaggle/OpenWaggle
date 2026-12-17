import * as Effect from 'effect/Effect'
import * as Equal from 'effect/Equal'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { platformPath } from '../platform/platform-services'
import { realPathAsStored } from './filesystem/real-path-as-stored'
import { isPlatformFailure } from '../platform/platform-file-errors'

function isWithinRoot(root: string, candidate: string) {
  const path = platformPath()
  const relative = path.relative(root, candidate)
  return relative.length > 0 && !relative.startsWith(`..${path.sep}`) && relative !== '..'
}

function assertManagedParent(realRoot: string, relativePath: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    let current = realRoot
    for (const segment of path.dirname(relativePath).split(path.sep)) {
      if (!segment || segment === '.') continue
      current = path.join(current, segment)
      const info = yield* fs.lstat(current)
      if (info.type !== 'Directory') {
        return yield* Effect.fail(
          new Error('Session resource cleanup parent is not a managed directory.'),
        )
      }
    }
  })
}

function sameFile(before: FileSystem.File.Info, after: FileSystem.File.Info) {
  return before.dev === after.dev && Equal.equals(before.ino, after.ino)
}

function removeExistingManagedFile(root: string, managedPath: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const lexicalRoot = path.resolve(root)
    const lexicalPath = path.resolve(managedPath)
    const realRoot = yield* realPathAsStored(lexicalRoot)
    const isUnderLexicalRoot = isWithinRoot(lexicalRoot, lexicalPath)
    const isUnderRealRoot = isWithinRoot(realRoot, lexicalPath)
    if (!isUnderLexicalRoot && !isUnderRealRoot) {
      return yield* Effect.fail(
        new Error('Session resource cleanup path escapes the managed resource directory.'),
      )
    }
    const relativePath = path.relative(isUnderLexicalRoot ? lexicalRoot : realRoot, lexicalPath)
    const candidate = path.join(realRoot, relativePath)
    yield* assertManagedParent(realRoot, relativePath)
    const before = yield* fs.lstat(candidate)
    if (before.type !== 'File') {
      return yield* Effect.fail(
        new Error('Session resource cleanup target is not a managed regular file.'),
      )
    }
    if ((yield* realPathAsStored(candidate)) !== candidate) {
      return yield* Effect.fail(
        new Error('Session resource cleanup target changed during validation.'),
      )
    }

    const tombstone = path.join(realRoot, `.deleting-${globalThis.crypto.randomUUID()}`)
    yield* fs.rename(candidate, tombstone)
    const after = yield* fs.lstat(tombstone)
    if (after.type !== 'File' || !sameFile(before, after)) {
      return yield* Effect.fail(
        new Error('Session resource cleanup target changed before deletion.'),
      )
    }
    yield* fs.remove(tombstone)
  })
}

/** Removes a managed file after checking it is one; a file already gone is removed. */
export function removeManagedSessionResource(root: string, managedPath: string) {
  return removeExistingManagedFile(root, managedPath).pipe(
    Effect.catchIf(
      (error) => isPlatformFailure(error, 'NotFound'),
      () => Effect.void,
    ),
  )
}
