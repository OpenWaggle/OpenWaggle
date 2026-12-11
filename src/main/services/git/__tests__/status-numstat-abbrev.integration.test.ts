import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getGitStatus } from '../status-service'
import { getLocalVcsStatus } from '../vcs-status-service'
import { createRepositoryWithWorktree, git } from './commit.test-harness'

/** The output of each tracked numstat Status ran: a `diff` with `--raw`. */
const recorded = vi.hoisted(() => {
  const rawNumstats: string[] = []
  return { rawNumstats }
})

vi.mock('../shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../shared')>()
  return {
    ...actual,
    runGit: async (...args: Parameters<typeof actual.runGit>) => {
      const result = await actual.runGit(...args)
      if (args[1].includes('--raw') && args[1].includes('--numstat')) {
        recorded.rawNumstats.push(result.stdout)
      }
      return result
    },
  }
})

const REAL_GIT_TEST_TIMEOUT_MS = 60_000
/** Git's default abbreviation, which the tracked numstat's output limit counts on. */
const ABBREVIATED_LENGTH = 7

/** The two object names of every raw record (`:<mode> <mode> <old> <new> <status>`). */
function rawObjectNames(stdout: string) {
  return stdout
    .split('\0')
    .filter((record) => record.startsWith(':'))
    .flatMap((record) => record.split(' ').slice(2, 4))
}

afterEach(() => {
  recorded.rawNumstats.length = 0
})

/*
 * Review round 4 of #610. A tracked numstat may print four times porcelain's output, counting on
 * Git's 7-digit object names; a person's core.abbrev=no wrote all 40 (64 under SHA-256), about 1.6
 * times the output for 27-byte paths, so Status could fail again under that limit.
 */
describe("Status's tracked numstats under core.abbrev=no", () => {
  it(
    'name each object with 7 digits',
    async () => {
      const { repository } = await createRepositoryWithWorktree()
      await git(repository, ['config', 'core.abbrev', 'no'])
      await writeFile(path.join(repository, 'seed.txt'), 'edited\n')
      await git(repository, ['add', 'seed.txt'])
      await writeFile(path.join(repository, 'seed.txt'), 'edited again\n')

      await Promise.all([
        getGitStatus(repository),
        getLocalVcsStatus(repository, { resolvePushDestination: false }),
      ])

      const names = recorded.rawNumstats.flatMap(rawObjectNames)
      expect(recorded.rawNumstats.length).toBeGreaterThanOrEqual(2)
      expect(names.length).toBeGreaterThan(0)
      expect(names.filter((name) => name.length !== ABBREVIATED_LENGTH)).toEqual([])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
