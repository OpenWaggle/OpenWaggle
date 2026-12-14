import { SESSION_FOLDER_MISSING_CODE } from '@shared/domain/session-worktree-messages'
import type { FolderMissingAnswer } from '@shared/types/folder-missing'
import * as Effect from 'effect/Effect'
import {
  isMissingPathError,
  missingSessionFolderSentence,
} from '../services/git/missing-session-folder'

export function folderMissingAnswer(message: string) {
  const answer: FolderMissingAnswer = { type: SESSION_FOLDER_MISSING_CODE, message }
  return answer
}

/**
 * Runs `read` in `folder`; when it failed because that Session folder no longer exists, such as a
 * worktree removed outside OpenWaggle, answers `onMissing` with the Host's sentence instead. A
 * window polls these reads, and refused, each poll was an error the desktop app logged. A read
 * that failed for any other reason, or in a folder that exists, still fails.
 */
export function whenFolderMissing<A, B, E, R>(
  folder: unknown,
  read: Effect.Effect<A, E, R>,
  onMissing: (message: string) => B,
) {
  return read.pipe(
    Effect.catch((error) =>
      Effect.gen(function* () {
        const missing =
          typeof folder === 'string' && isMissingPathError(error)
            ? yield* Effect.promise(() => missingSessionFolderSentence(folder))
            : null
        if (missing === null) return yield* Effect.fail(error)
        return onMissing(missing)
      }),
    ),
  )
}

/** {@link whenFolderMissing}, answering a {@link FolderMissingAnswer}. */
export function answerFolderMissing<A, E, R>(folder: unknown, read: Effect.Effect<A, E, R>) {
  return whenFolderMissing(folder, read, folderMissingAnswer)
}
