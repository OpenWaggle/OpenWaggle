import { BROWSER_PREVIEW_CAPTURE_LIMITS } from '@shared/types/browser-preview-controls'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import { runPlatformEffect } from '../../../platform/platform-services'
import { realPathAsStored } from '../../filesystem/real-path-as-stored'

const ARTIFACT_DIRECTORY_MODE = 0o700
const ARTIFACT_FILE_MODE = 0o600
const ARTIFACT_FILENAME = /^browser-(?:screenshot|recording)-[a-z0-9-]+\.(?:png|webm|mp4)$/u
const TEMP_ARTIFACT_FILENAME = /^\.browser-artifact-[a-f0-9-]+\.tmp$/u

interface ArtifactStorageLimits {
  readonly maxFiles: number
  readonly maxTotalBytes: number
}

interface StoredArtifactEntry {
  readonly name: string
  readonly path: string
  readonly size: number
  readonly mtimeMs: number
}

export class BrowserPreviewArtifactStorage {
  private mutationTail: Promise<void> = Promise.resolve()

  readonly directory: string
  private readonly limits: ArtifactStorageLimits

  constructor(
    directory: string,
    limits: ArtifactStorageLimits = {
      maxFiles: BROWSER_PREVIEW_CAPTURE_LIMITS.ARTIFACT_FILES,
      maxTotalBytes: BROWSER_PREVIEW_CAPTURE_LIMITS.ARTIFACT_TOTAL_BYTES,
    },
  ) {
    this.directory = directory
    this.limits = limits
  }

  write(kind: 'screenshot' | 'recording', extension: 'png' | 'webm' | 'mp4', data: Uint8Array) {
    const { directory, limits } = this
    return this.serialize(() =>
      runPlatformEffect(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem
          const path = yield* Path.Path
          yield* ensureArtifactDirectory(directory)
          const id = globalThis.crypto.randomUUID()
          const finalName = `browser-${kind}-${id}.${extension}`
          const finalPath = path.join(directory, finalName)
          const temporaryPath = path.join(directory, `.browser-artifact-${id}.tmp`)
          yield* fs.writeFile(temporaryPath, data, { flag: 'wx', mode: ARTIFACT_FILE_MODE }).pipe(
            Effect.andThen(fs.rename(temporaryPath, finalPath)),
            Effect.tapError(() => fs.remove(temporaryPath, { force: true }).pipe(Effect.ignore)),
          )
          yield* pruneArtifacts(directory, limits)
          return { id, path: finalPath }
        }),
      ),
    )
  }

  resolveOwnedArtifact(candidatePath: string) {
    const { directory } = this
    return runPlatformEffect(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        yield* ensureArtifactDirectory(directory)
        // Both in the letter case the volume stores: the artifact's path is compared here and
        // handed on as an attachment's.
        const resolvedDirectory = yield* realPathAsStored(directory)
        const resolvedCandidate = path.resolve(candidatePath)
        if (
          path.dirname(resolvedCandidate) !== path.resolve(directory) ||
          !ARTIFACT_FILENAME.test(path.basename(resolvedCandidate))
        ) {
          return yield* Effect.fail(
            new Error('Browser preview artifact is outside the managed artifact directory.'),
          )
        }
        const candidateStat = yield* fs.lstat(resolvedCandidate)
        if (candidateStat.type !== 'File') {
          return yield* Effect.fail(new Error('Browser preview artifact must be a regular file.'))
        }
        const canonicalCandidate = yield* realPathAsStored(resolvedCandidate)
        if (path.dirname(canonicalCandidate) !== resolvedDirectory) {
          return yield* Effect.fail(
            new Error('Browser preview artifact resolved outside the managed artifact directory.'),
          )
        }
        return canonicalCandidate
      }),
    )
  }

  private serialize<T>(operation: () => Promise<T>) {
    const result = this.mutationTail.then(operation, operation)
    this.mutationTail = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }
}

function ensureArtifactDirectory(directory: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    yield* fs.makeDirectory(directory, { recursive: true, mode: ARTIFACT_DIRECTORY_MODE })
    const stat = yield* fs.lstat(directory)
    if (stat.type !== 'Directory') {
      return yield* Effect.fail(
        new Error('Browser preview artifact directory must be a real directory.'),
      )
    }
    yield* fs.chmod(directory, ARTIFACT_DIRECTORY_MODE)
  })
}

function pruneArtifacts(directory: string, limits: ArtifactStorageLimits) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directoryEntries = yield* fs.readDirectoryEntries(directory)
    const files: StoredArtifactEntry[] = []
    for (const entry of directoryEntries) {
      const entryPath = path.join(directory, entry.name)
      if (TEMP_ARTIFACT_FILENAME.test(entry.name)) {
        yield* fs.remove(entryPath, { force: true })
        continue
      }
      if (entry.type !== 'File' || !ARTIFACT_FILENAME.test(entry.name)) continue
      const stat = yield* fs.lstat(entryPath)
      if (stat.type !== 'File') continue
      files.push({
        name: entry.name,
        path: entryPath,
        size: Number(stat.size),
        mtimeMs: Option.getOrElse(
          Option.map(stat.mtime, (mtime) => mtime.getTime()),
          () => 0,
        ),
      })
    }

    files.sort((left, right) => right.mtimeMs - left.mtimeMs || left.name.localeCompare(right.name))
    let retainedBytes = 0
    for (const [index, entry] of files.entries()) {
      retainedBytes += entry.size
      if (index < limits.maxFiles && retainedBytes <= limits.maxTotalBytes) continue
      yield* fs.remove(entry.path, { force: true })
    }
  })
}
