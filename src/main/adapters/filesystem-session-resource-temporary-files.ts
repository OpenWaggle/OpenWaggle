import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'

export const SESSION_RESOURCE_TEMPORARY_SUFFIX = '.tmp'
const LEGACY_RANDOM_TEMPORARY_PATTERN =
  /^\.[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.tmp$/u

function removeLegacyRandomTemporaryFiles(sessionDirectory: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const entries = yield* fs.readDirectoryEntries(sessionDirectory)
    yield* Effect.forEach(
      entries.filter(
        (entry) => entry.type === 'File' && LEGACY_RANDOM_TEMPORARY_PATTERN.test(entry.name),
      ),
      (entry) => fs.remove(path.join(sessionDirectory, entry.name), { force: true }),
      { concurrency: 'unbounded', discard: true },
    )
  })
}

export function createSessionResourceTemporaryPathManager() {
  const sweptSessionDirectories = new Set<string>()
  return (sessionDirectory: string, targetPath: string) =>
    Effect.gen(function* () {
      if (!sweptSessionDirectories.has(sessionDirectory)) {
        yield* removeLegacyRandomTemporaryFiles(sessionDirectory)
        sweptSessionDirectories.add(sessionDirectory)
      }
      const temporaryPath = `${targetPath}${SESSION_RESOURCE_TEMPORARY_SUFFIX}`
      yield* FileSystem.FileSystem.use((fs) => fs.remove(temporaryPath, { force: true }))
      return temporaryPath
    })
}
