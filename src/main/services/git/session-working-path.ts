import { realPathOf } from '../../adapters/git/platform-files'
import { platformPath } from '../../platform/platform-services'
import type { SessionId } from '@shared/types/brand'
import { resolveSessionWorkingDir } from '@shared/utils/worktree'
import * as Effect from 'effect/Effect'
import { SessionProjectionRepository } from '../../ports/session-projection-repository'
import { BOUNDED_TOOL_OUTPUT } from '../../ports/session-repository'
import { missingSessionFolderSentence } from './missing-session-folder'
import { resolveRepositoryRoot } from './repository-root'

/**
 * The Host's sentence when `requestedWorkingPath` is the Session's own folder and that folder is
 * gone, such as a worktree removed outside OpenWaggle; null otherwise. {@link
 * verifySessionWorkingPath} answers no for it, which would read as another Session's folder.
 */
export function sessionFolderMissingSentence(sessionId: SessionId, requestedWorkingPath: string) {
  return Effect.gen(function* () {
    const session = yield* (yield* SessionProjectionRepository).getOptional(
      sessionId,
      BOUNDED_TOOL_OUTPUT,
    )
    const expected = session ? resolveSessionWorkingDir(session, session.projectPath) : null
    const path = platformPath()
    if (!expected || path.resolve(expected) !== path.resolve(requestedWorkingPath)) return null
    return yield* Effect.promise(() => missingSessionFolderSentence(expected))
  }).pipe(Effect.catch(() => Effect.succeed(null)))
}

/** Verify that a Git mutation targets the working tree owned by its originating Session. */
export function verifySessionWorkingPath(sessionId: SessionId, requestedWorkingPath: string) {
  return Effect.gen(function* () {
    const sessions = yield* SessionProjectionRepository
    const session = yield* sessions.getOptional(sessionId, BOUNDED_TOOL_OUTPUT)
    if (!session) return false
    const expectedWorkingPath = resolveSessionWorkingDir(session, session.projectPath)
    if (!expectedWorkingPath) return false
    // A rejection is a failure, not a defect, so a folder that is gone answers no below.
    const [requestedRoot, expectedRoot] = yield* Effect.tryPromise(() =>
      Promise.all([
        resolveRepositoryRoot(requestedWorkingPath).then((root) => root ?? requestedWorkingPath),
        resolveRepositoryRoot(expectedWorkingPath).then((root) => root ?? expectedWorkingPath),
      ]),
    )
    // In the letter case the volume stores, so one folder typed two ways is the same root.
    const [realRequestedRoot, realExpectedRoot] = yield* Effect.tryPromise(() =>
      Promise.all([realPathOf(requestedRoot), realPathOf(expectedRoot)]),
    )
    return realRequestedRoot === realExpectedRoot
  }).pipe(Effect.catch(() => Effect.succeed(false)))
}
