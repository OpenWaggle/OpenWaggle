import type { ChildProcess } from 'node:child_process'
import { realpath, writeFile } from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { unusedGitSessionStore } from '../../../application/__tests__/git-host-test-services'
import { dispatchHostUiGitOperation } from '../../../application/host-ui-git-dispatcher'
import type { HostUiGitChannel } from '../../../application/host-ui-git-operations'
import { createRepositoryWithWorktree, git } from './commit.test-harness'
import { startProcessHolding } from './mutation-lock-other-process.test-support'

// A local mutation's wait is a second here and every longer one twenty, so that the other process
// can keep the lock for longer than the one and far less than the others.
vi.mock('../git-mutation-bounds', async (importOriginal) => {
  const real = await importOriginal<typeof import('../git-mutation-bounds')>()
  const ONE_SECOND_MS = 1000
  const TWENTY_SECONDS_MS = 20_000
  return {
    ...real,
    GIT_LOCAL_MUTATION_WAIT_LIMIT_MS: ONE_SECOND_MS,
    GIT_COMMIT_WAIT_LIMIT_MS: TWENTY_SECONDS_MS,
    GIT_STACKED_ACTION_WAIT_LIMIT_MS: TWENTY_SECONDS_MS,
  }
})

const TEST_TIMEOUT_MS = 60_000
/** Longer than a local mutation waits here, so one would have been refused by now. */
const PAST_THE_LOCAL_LIMIT_MS = 2500

function sleep(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })
}

/*
 * Every mutation waited five minutes for another OpenWaggle process, the limit of a local one. A
 * commit there may run a hook for fifteen, so a commit here was refused while the one it waited
 * for was still well within its time. Each mutation now waits as long as its own Git may run.
 */
describe('how long a Git mutation waits for another OpenWaggle process', () => {
  let repository = ''
  let other: Awaited<ReturnType<typeof startProcessHolding>> | null = null
  const children: ChildProcess[] = []

  beforeEach(async () => {
    repository = await realpath((await createRepositoryWithWorktree()).repository)
    await writeFile(path.join(repository, 'seed.txt'), 'changed\n')
    other = await startProcessHolding(path.join(repository, '.git'))
    children.push(other.child)
  })

  afterEach(() => {
    for (const child of children.splice(0)) child.kill('SIGKILL')
  })

  function hostAnswers(channel: HostUiGitChannel, ...args: unknown[]) {
    const operation = dispatchHostUiGitOperation(channel, args, { negotiatedRevision: undefined })
    return Effect.runPromise(Effect.provide(operation, unusedGitSessionStore()))
  }

  /** `answer` once the other process has kept the lock past a local mutation's wait, then ended. */
  async function afterTheOtherTookItsTime(answer: Promise<unknown>) {
    const sooner = await Promise.race([
      answer,
      sleep(PAST_THE_LOCAL_LIMIT_MS).then(() => 'still waiting'),
    ])
    await other?.giveBack()
    return { sooner, answer: await answer }
  }

  it(
    'lets a commit wait longer than a local mutation does, and commits once the other has ended',
    async () => {
      const waited = await afterTheOtherTookItsTime(
        hostAnswers('git:commit', repository, {
          message: 'Change the seed',
          amend: false,
          paths: ['seed.txt'],
        }),
      )

      expect(waited.sooner).toBe('still waiting')
      expect(waited.answer).toMatchObject({ ok: true })
      expect((await git(repository, ['rev-list', '--count', 'HEAD'])).trim()).toBe('2')
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'lets a stacked action wait as long, and runs it once the other has ended',
    async () => {
      const waited = await afterTheOtherTookItsTime(
        hostAnswers(
          'git:stacked-action:run-confirmed',
          repository,
          { action: 'commit', commitMessage: 'Change the seed', paths: ['seed.txt'] },
          null,
        ),
      )

      expect(waited.sooner).toBe('still waiting')
      expect(waited.answer).toMatchObject({ kind: 'ran', result: { ok: true } })
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'still refuses Stage all after its own, shorter wait',
    async () => {
      const answer = await hostAnswers('git:working-tree:stage-all', repository)

      expect(answer).toMatchObject({
        ok: false,
        message: expect.stringContaining('did not finish within 1 second.'),
      })
    },
    TEST_TIMEOUT_MS,
  )
})
