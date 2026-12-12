import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { SESSION_FOLDER_MISSING_MESSAGE } from '@shared/domain/session-worktree-messages'
import { SessionId } from '@shared/types/brand'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { SessionProjectionRepository } from '../../../ports/session-projection-repository'
import { sessionFolderMissingSentence, verifySessionWorkingPath } from '../session-working-path'

const SESSION_ID = SessionId('session-gone-worktree')

function withWorktree(worktreePath: string) {
  return Effect.provideService(
    SessionProjectionRepository,
    fromPartial<SessionProjectionRepository['Service']>({
      getOptional: () =>
        Effect.succeed(
          fromPartial({ projectPath: tmpdir(), workspaceKind: 'worktree', worktreePath }),
        ),
    }),
  )
}

/*
 * QA round 21: with a Session worktree removed outside OpenWaggle, reading its folder's real path
 * rejected inside Effect.promise, a defect the catch for "not this Session's" never saw, so a
 * Change request panel bound to that Session refused each read the window retried.
 */
describe("whether a working path is a Session's, once its folder is gone", () => {
  it('answers no instead of failing', async () => {
    const gone = path.join(tmpdir(), `openwaggle-removed-worktree-${randomUUID()}`)

    await expect(
      Effect.runPromise(verifySessionWorkingPath(SESSION_ID, gone).pipe(withWorktree(gone))),
    ).resolves.toBe(false)
  })

  it("still answers yes for the Session's folder that exists", async () => {
    const folder = tmpdir()

    await expect(
      Effect.runPromise(verifySessionWorkingPath(SESSION_ID, folder).pipe(withWorktree(folder))),
    ).resolves.toBe(true)
  })

  it("names the gone folder only when it is the Session's own", async () => {
    const gone = path.join(tmpdir(), `openwaggle-removed-worktree-${randomUUID()}`)
    const other = path.join(tmpdir(), `openwaggle-other-worktree-${randomUUID()}`)
    const sentence = (requested: string) =>
      Effect.runPromise(
        sessionFolderMissingSentence(SESSION_ID, requested).pipe(withWorktree(gone)),
      )

    await expect(sentence(gone)).resolves.toBe(SESSION_FOLDER_MISSING_MESSAGE)
    await expect(sentence(other)).resolves.toBeNull()
  })
})
