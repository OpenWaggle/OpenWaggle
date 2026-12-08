import { access, chmod, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { commitGitReportingTreeChange } from '../commit'
import { gitMutationStopMessage, runBoundedGitMutation } from '../git-mutation-bounds'
import { createRepositoryWithWorktree, git } from './commit.test-harness'

const REAL_GIT_TEST_TIMEOUT_MS = 60_000
/** Far longer than either bound below, so only the bound can end the hook. */
const HANGING_HOOK_SECONDS = 30
const SHORT_LIMIT_MS = 300
const SHORT_GRACE_MS = 200

async function repositoryWithHangingHook() {
  const { repository } = await createRepositoryWithWorktree()
  const hook = path.join(repository, '.git', 'hooks', 'pre-commit')
  await writeFile(hook, `#!/bin/sh\nsleep ${String(HANGING_HOOK_SECONDS)}\n`)
  await chmod(hook, 0o755)
  await writeFile(path.join(repository, 'seed.txt'), 'changed\n')
  return repository
}

function commit(repository: string) {
  return commitGitReportingTreeChange(repository, {
    message: 'Never lands',
    amend: false,
    paths: ['seed.txt'],
  })
}

/*
 * A Git mutation runs to its end under the repository's lock (ADR 0079), so a hook that never
 * exits must not hold the repository, or a Host drain, forever.
 */
describe('bounds on the Git children of a mutation', () => {
  it(
    'stops a child that passes its limit and says which limit',
    { timeout: REAL_GIT_TEST_TIMEOUT_MS },
    async () => {
      const repository = await repositoryWithHangingHook()
      const startedAt = Date.now()

      const outcome = await runBoundedGitMutation(SHORT_LIMIT_MS, () => commit(repository))

      expect(Date.now() - startedAt).toBeLessThan((HANGING_HOOK_SECONDS * 1000) / 2)
      expect(outcome.stopped).toBe('limit')
      expect(outcome.value.result.ok).toBe(false)
      expect((await git(repository, ['log', '-1', '--pretty=%s'])).trim()).toBe('Initial commit')
      // Git cleaned up its index lock when it was stopped, so the next mutation can run.
      await expect(access(path.join(repository, '.git', 'index.lock'))).rejects.toThrow()
    },
  )

  it(
    'stops a child a grace after the Host starts draining',
    { timeout: REAL_GIT_TEST_TIMEOUT_MS },
    async () => {
      const repository = await repositoryWithHangingHook()
      const startedAt = Date.now()

      const outcome = await runBoundedGitMutation(60_000, () => commit(repository), {
        isDraining: () => true,
        graceMs: SHORT_GRACE_MS,
      })

      expect(Date.now() - startedAt).toBeLessThan((HANGING_HOOK_SECONDS * 1000) / 2)
      expect(outcome.stopped).toBe('host-stopping')
      expect(gitMutationStopMessage('host-stopping', 60_000)).toContain('Session Host was stopping')
      // Every mutation may be stopped, a checkout or a revert as well as a commit.
      for (const stop of ['host-stopping', 'limit'] as const) {
        expect(gitMutationStopMessage(stop, 60_000)).toMatch(
          / Git may have finished part of its work first, so check the working tree and the last commit before you try again\.$/u,
        )
      }
      expect((await git(repository, ['log', '-1', '--pretty=%s'])).trim()).toBe('Initial commit')
    },
  )
})
