import fs from 'node:fs/promises'
import path from 'node:path'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createHandoffRepository,
  git,
  REAL_GIT_TEST_TIMEOUT_MS,
} from '../../adapters/__tests__/workspace-handoff-git.test-support'
import {
  createWorktreeSpaceService,
  measureReclaimableBytes,
} from '../../adapters/filesystem-worktree-space-service'
import { listGitWorktrees } from '../../adapters/git/worktree'
import { GitWorktreeService, type GitWorktreeServiceShape } from '../../ports/git-worktree-service'
import {
  WorktreeSpaceService,
  type WorktreeSpaceServiceShape,
} from '../../ports/worktree-space-service'
import { measureWorktreeOperation } from '../worktree-operations'

/** Git's worktree list, the only part of the service a measurement asks for. */
const gitLayer = Layer.succeed(
  GitWorktreeService,
  fromPartial<GitWorktreeServiceShape>({
    list: (projectPath: string) => Effect.promise(() => listGitWorktrees(projectPath)),
  }),
)

/*
 * QA round 19 of #610, item 6. Settings > Worktrees measures its rows one at a time, so a
 * measurement asked for before a Remove reached the Host after it, and the IPC handler threw
 * "This worktree is no longer registered." in the main log. A worktree that is gone is a typed
 * answer the page drops, whether it went before its measurement started or while it waited.
 */
describe('measuring a worktree that was removed', () => {
  let temporaryRoot = ''
  let repository = ''
  let worktree = ''

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    await git(repository, ['worktree', 'add', '--quiet', '-b', 'feature', 'feature-wt', 'main'])
    // Git lists a worktree by its real path (macOS's temporary folder is behind a link).
    worktree = await fs.realpath(path.join(repository, 'feature-wt'))
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  function measure(space: WorktreeSpaceServiceShape) {
    const provided = measureWorktreeOperation(repository, worktree).pipe(
      Effect.provide(Layer.merge(gitLayer, Layer.succeed(WorktreeSpaceService, space))),
    )
    return Effect.runPromise(
      fromAny<Effect.Effect<Effect.Success<typeof provided>, unknown>, typeof provided>(provided),
    )
  }

  it(
    'says it is no longer registered when it went before the measurement',
    async () => {
      await expect(measure(createWorktreeSpaceService())).resolves.toMatchObject({
        path: worktree,
        reclaimableBytes: expect.any(Number),
      })
      await git(repository, ['worktree', 'remove', worktree])

      await expect(measure(createWorktreeSpaceService())).resolves.toEqual({
        path: worktree,
        registered: false,
      })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'says it is no longer registered when it went while the measurement waited',
    async () => {
      const space = createWorktreeSpaceService({
        measure: async (folder) => {
          await git(repository, ['worktree', 'remove', worktree])
          return measureReclaimableBytes(folder)
        },
      })

      await expect(measure(space)).resolves.toEqual({ path: worktree, registered: false })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
