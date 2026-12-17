import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { SessionId } from '@shared/types/brand'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it } from 'vitest'
import { SessionProjectionRepository } from '../../../ports/session-projection-repository'
import {
  otherCaseOf,
  temporaryVolumeIgnoresCase,
} from '../../../utils/__tests__/case-insensitive-volume-test-support'
import { verifySessionWorkingPath } from '../session-working-path'

const SESSION_ID = SessionId('session-letter-case')
const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true })),
  )
})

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

describe("whether a working path is a Session's", () => {
  // Runs where the temporary folder's volume ignores letter case (macOS by default): only there is
  // the Session's folder `worktree` also `WORKTREE`.
  it.skipIf(!temporaryVolumeIgnoresCase())(
    "answers yes for the Session's folder typed in another letter case",
    async () => {
      const directory = await realpath(await mkdtemp(path.join(tmpdir(), 'openwaggle-session-')))
      temporaryDirectories.push(directory)
      const folder = path.join(directory, 'worktree')
      await mkdir(folder)

      await expect(
        Effect.runPromise(
          verifySessionWorkingPath(SESSION_ID, otherCaseOf(folder)).pipe(withWorktree(folder)),
        ),
      ).resolves.toBe(true)
    },
  )
})
