import { describe, expect, it } from 'vitest'
import { runBoundedGitMutation } from '../git-mutation-bounds'
import { streamGit } from '../../../adapters/git/stream-git'
import { createRepositoryWithWorktree } from './commit.test-harness'

const REAL_GIT_TEST_TIMEOUT_MS = 60_000
const SHORT_LIMIT_MS = 2_000
const HANG_SECONDS = 30

/*
 * The streamed Git reads (the untracked listing and the working-tree diff) run under the same child
 * limit, drain grace and process-tree stop as `runGit` (ADR 0079).
 */
describe.skipIf(process.platform === 'win32')(
  'streamGit',
  { timeout: REAL_GIT_TEST_TIMEOUT_MS },
  () => {
    it('hands Git output over as it arrives', async () => {
      const { repository } = await createRepositoryWithWorktree()
      const chunks: Buffer[] = []

      const result = await streamGit(repository, ['log', '--format=%s'], (chunk) =>
        chunks.push(chunk),
      )

      expect(result.code).toBe(0)
      expect(Buffer.concat(chunks).toString('utf8')).toBe('Initial commit\n')
    })

    it('is stopped at the child limit, with what it started', async () => {
      const { repository } = await createRepositoryWithWorktree()
      const startedAt = Date.now()

      const { value, stopped } = await runBoundedGitMutation(SHORT_LIMIT_MS, () =>
        streamGit(
          repository,
          ['-c', `alias.hang=!sleep ${String(HANG_SECONDS)}`, 'hang'],
          () => undefined,
        ),
      )

      expect(stopped).toBe('limit')
      expect(value.timedOut).toBe(true)
      expect(Date.now() - startedAt).toBeLessThan((HANG_SECONDS * 1000) / 2)
    })
  },
)
