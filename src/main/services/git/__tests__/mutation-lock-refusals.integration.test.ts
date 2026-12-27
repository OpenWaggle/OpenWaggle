import type { ChildProcess } from 'node:child_process'
import { realpath, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createGitWorktree, removeGitWorktree } from '../../../adapters/git/worktree'
import { unusedGitSessionStore } from '../../../application/__tests__/git-host-test-services'
import { dispatchHostUiGitOperation } from '../../../application/host-ui-git-dispatcher'
import type { HostUiGitChannel } from '../../../application/host-ui-git-operations'
import { mergeConfirmedSessionChangeRequest } from '../../source-control/session-change-request-merge'
import { gitMutationLockFile } from '../mutation-lock-file'
import { createRepositoryWithWorktree, git } from './commit.test-harness'
import { startProcessHolding } from './mutation-lock-other-process.test-support'

// How long each mutation waits for another process is its own limit: a second here for all of
// them, so that no case waits minutes. Everything else is the product's own, and so is the other
// process.
vi.mock('../git-mutation-bounds', async (importOriginal) => {
  const real = await importOriginal<typeof import('../git-mutation-bounds')>()
  const ONE_SECOND_MS = 1000
  return {
    ...real,
    GIT_LOCAL_MUTATION_WAIT_LIMIT_MS: ONE_SECOND_MS,
    GIT_COMMIT_WAIT_LIMIT_MS: ONE_SECOND_MS,
    GIT_STACKED_ACTION_WAIT_LIMIT_MS: ONE_SECOND_MS,
  }
})

const TEST_TIMEOUT_MS = 60_000

/*
 * Another OpenWaggle process keeps the repository's lock for longer than a mutation here waits.
 * The lock's refusal was thrown inside the Effect that takes it, so a commit, a stage or a branch
 * change ended as a defect, and the window got a failed request in place of the answer it shows.
 * Each mutation now answers its ordinary refusal, with the sentence that names the other process.
 */
describe('a Git mutation refused because another OpenWaggle process keeps the lock', () => {
  let repository = ''
  let worktree = ''
  let sentence = ''
  let other: ChildProcess | null = null

  beforeEach(async () => {
    const created = await createRepositoryWithWorktree()
    repository = await realpath(created.repository)
    worktree = await realpath(created.worktree)
    await writeFile(path.join(repository, 'seed.txt'), 'changed\n')
    const gitDir = path.join(repository, '.git')
    const holder = await startProcessHolding(gitDir)
    other = holder.child
    sentence = `Another OpenWaggle process (number ${String(holder.pid)}) is changing the Git repository at ${gitDir} and did not finish within 1 second. Try again when it has finished. If no other OpenWaggle is running, delete ${gitMutationLockFile(gitDir)} and try again.`
  })

  afterEach(() => {
    other?.kill('SIGKILL')
  })

  /** What the Session Host answers the window for a Git channel. */
  function hostAnswers(channel: HostUiGitChannel, ...args: unknown[]) {
    const operation = dispatchHostUiGitOperation(channel, args, { negotiatedRevision: undefined })
    return Effect.runPromise(Effect.provide(operation, unusedGitSessionStore()))
  }

  const refusal = () => ({ ok: false, code: 'unknown', message: sentence })

  it(
    'answers a commit with the sentence, and commits nothing',
    async () => {
      const answer = await hostAnswers('git:commit', repository, {
        message: 'Change the seed',
        amend: false,
        paths: ['seed.txt'],
      })

      expect(answer).toEqual(refusal())
      expect((await git(repository, ['rev-list', '--count', 'HEAD'])).trim()).toBe('1')
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'answers Stage all with the sentence, and stages nothing',
    async () => {
      const answer = await hostAnswers('git:working-tree:stage-all', repository)

      expect(answer).toEqual(refusal())
      expect(await git(repository, ['diff', '--cached', '--name-only'])).toBe('')
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'answers a branch creation and a checkout with the sentence',
    async () => {
      const created = await hostAnswers('git:branches:create', repository, { name: 'topic' })
      const checkedOut = await hostAnswers('git:branches:checkout', repository, { name: 'main' })

      expect([created, checkedOut]).toEqual([refusal(), refusal()])
      expect(await git(repository, ['branch', '--list', 'topic'])).toBe('')
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'answers a confirmed Revert all with the sentence, and reverts nothing',
    async () => {
      const candidate = await hostAnswers('git:working-tree:revert-all-candidate', repository)
      const fingerprint: unknown = Reflect.get(Object(candidate), 'fingerprint')

      const answer = await hostAnswers(
        'git:working-tree:revert-all-confirmed',
        repository,
        fingerprint,
      )

      expect(answer).toEqual(refusal())
      expect(await git(repository, ['status', '--porcelain'])).toContain('seed.txt')
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'answers a confirmed stacked action as one that ran and was refused in its commit',
    async () => {
      const answer = await hostAnswers(
        'git:stacked-action:run-confirmed',
        repository,
        { action: 'commit', commitMessage: 'Change the seed', paths: ['seed.txt'] },
        null,
      )

      expect(answer).toEqual({ kind: 'ran', result: { ...refusal(), phase: 'commit' } })
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'answers the checkout and the merge of a change request with the sentence',
    async () => {
      // The checkout takes the lock first. An adoption (`fetch`) reads the host before it, so in
      // this repository, which has no provider, it would answer that and never reach the lock.
      const checkedOut = await hostAnswers(
        'git:change-request:checkout',
        repository,
        'https://example.test/acme/app/pull/1',
        'checkout',
      )
      const merged = await Effect.runPromise(
        Effect.provide(
          mergeConfirmedSessionChangeRequest(SessionId('session-1'), repository, {
            url: 'https://example.test/acme/app/pull/1',
            expectedHeadCommit: 'abc123',
            method: 'merge',
          }),
          unusedGitSessionStore(),
        ),
      )

      expect([checkedOut, merged]).toEqual([refusal(), refusal()])
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'answers a worktree creation and a removal with the sentence',
    async () => {
      const added = path.join(path.dirname(repository), `${path.basename(repository)}-added`)

      const created = await createGitWorktree(repository, {
        path: added,
        branch: 'ow/added',
        baseRef: 'main',
      })
      const removed = await removeGitWorktree(repository, { path: worktree })

      expect([created, removed]).toEqual([refusal(), refusal()])
      expect(await git(repository, ['worktree', 'list'])).toContain(worktree)
      expect(await git(repository, ['worktree', 'list'])).not.toContain(added)
    },
    TEST_TIMEOUT_MS,
  )
})
