import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getGitStatus } from '../status-service'
import { createRepositoryWithWorktree } from './commit.test-harness'

interface AddCall {
  readonly pathspecs: number
  readonly milliseconds: number
}

const recorded = vi.hoisted(() => {
  const adds: AddCall[] = []
  return { adds }
})

vi.mock('../shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../shared')>()
  return {
    ...actual,
    runGit: async (...args: Parameters<typeof actual.runGit>) => {
      const [, gitArgs, options] = args
      const startedAt = performance.now()
      const result = await actual.runGit(...args)
      if (gitArgs.includes('add') && gitArgs.includes('--intent-to-add')) {
        const separator = gitArgs.indexOf('--')
        const fromArgs = separator === -1 ? 0 : gitArgs.length - separator - 1
        const fromInput = options?.input === undefined ? 0 : options.input.split('\0').length
        recorded.adds.push({
          pathspecs: fromArgs + fromInput,
          milliseconds: performance.now() - startedAt,
        })
      }
      return result
    },
  }
})

const REAL_GIT_TEST_TIMEOUT_MS = 120_000
const FILES_PER_FOLDER = 500
const WRITE_BATCH = 500
const MANY_FILES = 20_000
/*
 * Adding 20,000 untracked files one pathspec each took 5.8 s on an M-series Mac (Git matches every
 * walked file against every pathspec); `add --intent-to-add --all` took 0.6 s.
 */
const ADD_BOUND_MS = 2_000

afterEach(() => {
  recorded.adds.length = 0
})

async function writeUntracked(repository: string, from: number, count: number) {
  const names = Array.from({ length: count }, (_, offset) => from + offset)
  for (let start = 0; start < names.length; start += WRITE_BATCH) {
    await Promise.all(
      names.slice(start, start + WRITE_BATCH).map(async (index) => {
        const folder = path.join(
          repository,
          'node_modules',
          `p${String(Math.floor(index / FILES_PER_FOLDER))}`,
        )
        await mkdir(folder, { recursive: true })
        await writeFile(
          path.join(folder, `f${String(index)}.js`),
          `module.exports = ${String(index)}\n`,
        )
      }),
    )
  }
}

/*
 * Status counts the lines of every untracked file, with no cap: a project whose node_modules is not
 * ignored yet has tens of thousands. Its cost must grow with the files, not with their square.
 */
describe(
  'Status line counts of many untracked files',
  { timeout: REAL_GIT_TEST_TIMEOUT_MS },
  () => {
    it('hands Git the same pathspecs for 20 untracked files as for 200', async () => {
      const { repository } = await createRepositoryWithWorktree()
      await writeUntracked(repository, 0, 20)
      const few = await getGitStatus(repository)
      const fewAdds = recorded.adds.map((call) => call.pathspecs)
      recorded.adds.length = 0
      await writeUntracked(repository, 20, 180)

      const many = await getGitStatus(repository)

      expect(recorded.adds.map((call) => call.pathspecs)).toEqual(fewAdds)
      expect([few.additions, many.additions]).toEqual([20, 200])
    })

    it(`adds ${String(MANY_FILES)} untracked files in under ${String(ADD_BOUND_MS)} ms`, async () => {
      const { repository } = await createRepositoryWithWorktree()
      await writeUntracked(repository, 0, MANY_FILES)

      const status = await getGitStatus(repository)

      expect(status.additions).toBe(MANY_FILES)
      expect(recorded.adds).toHaveLength(1)
      expect(recorded.adds[0]?.milliseconds).toBeLessThan(ADD_BOUND_MS)
    })
  },
)
