import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { isPlatformFailure } from '../../platform/platform-file-errors'
import { runPlatformEffect } from '../../platform/platform-services'

export function completeJournaledSessionFileDeletion(
  filePath: string | null,
  stagedPath: string | null,
) {
  if (!filePath || !stagedPath) return Promise.resolve()
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      yield* fs.rename(filePath, stagedPath).pipe(
        Effect.catchIf(
          (error) => isPlatformFailure(error, 'NotFound'),
          () => Effect.void,
        ),
      )
      yield* fs.remove(stagedPath, { force: true })
    }),
  )
}

/** Removes files outright; files already gone are not an error, so a retry can repeat it. */
export function removeSessionFiles(filePaths: readonly string[]) {
  return runPlatformEffect(
    FileSystem.FileSystem.use((fs) =>
      Effect.forEach(filePaths, (filePath) => fs.remove(filePath, { force: true }), {
        discard: true,
      }),
    ),
  )
}
