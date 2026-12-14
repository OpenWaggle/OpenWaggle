import { execFile } from 'node:child_process'
import { mkdtemp, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import { getGitStatus } from '../status-service'
import { repositoryStatus } from './repository-status.test-support'

const execFileAsync = promisify(execFile)
const REAL_GIT_TEST_TIMEOUT_MS = 60_000
const TRACKED_FILES = 40
/** Enough adds that, without the fix, a poll's lock meets one; under a second in all. */
const PERSON_ADDS = TRACKED_FILES - 1
const POLLS = 3
/** Before any entry of the index was written, so every entry reads as racily clean. */
const PAST = new Date('2020-01-01T00:00:00Z')

/** A Git command as a person runs it in a terminal: their own environment, no app settings. */
async function personGit(cwd: string, args: readonly string[]) {
  const { stdout } = await execFileAsync('git', args, { cwd })
  return stdout
}

let repository: string | null = null

async function trackedRepository() {
  const folder = await mkdtemp(path.join(tmpdir(), 'openwaggle-status-poll-'))
  repository = folder
  await personGit(folder, ['init', '--initial-branch=main'])
  await personGit(folder, ['config', 'user.name', 'OpenWaggle Test'])
  await personGit(folder, ['config', 'user.email', 'openwaggle@example.test'])
  for (let index = 0; index < TRACKED_FILES; index += 1) {
    await writeFile(path.join(folder, `file-${String(index)}.txt`), `${String(index)}\n`)
  }
  await personGit(folder, ['add', '--all'])
  await personGit(folder, ['commit', '-m', 'Initial commit'])
  return folder
}

afterEach(async () => {
  if (repository) await rm(repository, { recursive: true, force: true })
  repository = null
})

/*
 * Review C, round 8: in a Session worktree a person's `git add` succeeded and the next status had
 * it unstaged, and their commits failed on index.lock. The app polls `git status`, which read the
 * index, took index.lock and wrote the index back: a stale copy over the add, or a held lock.
 */
describe("the app's Status read beside a person's own Git commands", () => {
  it(
    'never writes the index, even when the index asks to be refreshed',
    async () => {
      const folder = await trackedRepository()
      const index = path.join(folder, '.git', 'index')
      // Every entry now looks newer than the index: a plain status would refresh and write it.
      await utimes(index, PAST, PAST)

      for (let poll = 0; poll < POLLS; poll += 1) repositoryStatus(await getGitStatus(folder))

      expect((await stat(index)).mtime).toEqual(PAST)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    "takes no lock a person's git add then fails on, and leaves each add staged",
    async () => {
      const folder = await trackedRepository()
      let polling = true
      const poll = (async () => {
        while (polling) repositoryStatus(await getGitStatus(folder))
      })()
      const failures: string[] = []
      try {
        for (let add = 0; add < PERSON_ADDS; add += 1) {
          const file = `file-${String(add)}.txt`
          await writeFile(path.join(folder, file), `changed ${String(add)}\n`)
          await personGit(folder, ['add', '--', file]).catch((error: unknown) => {
            failures.push(error instanceof Error ? error.message : String(error))
          })
        }
      } finally {
        polling = false
        await poll
      }

      expect(failures).toEqual([])
      const staged = (await personGit(folder, ['diff', '--cached', '--name-only'])).split('\n')
      expect(staged.filter(Boolean)).toHaveLength(PERSON_ADDS)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
