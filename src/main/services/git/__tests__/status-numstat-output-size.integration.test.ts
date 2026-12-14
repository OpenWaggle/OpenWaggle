import { mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getGitStatus } from '../status-service'
import { getLocalVcsStatus } from '../vcs-status-service'
import { createRepositoryWithWorktree, git } from './commit.test-harness'
import { repositoryStatus } from './repository-status.test-support'

const REAL_GIT_TEST_TIMEOUT_MS = 120_000
const FOLDER_NAME_LENGTH = 200
const FOLDER_DEPTH = 4
const WRITE_BATCH = 500
/*
 * Paths of about 815 bytes: Git's porcelain and plain numstat of these files are about 2.8 MB,
 * under the 5 MiB a Git read is allowed by default, and a numstat with `--raw`, which writes each
 * path twice, is about 5.8 MB, over it.
 */
const FILE_COUNT = 3_500

const folder = Array.from({ length: FOLDER_DEPTH }, () => 'd'.repeat(FOLDER_NAME_LENGTH)).join('/')

async function writeFiles(repository: string, text: string) {
  await mkdir(path.join(repository, folder), { recursive: true })
  for (let start = 0; start < FILE_COUNT; start += WRITE_BATCH) {
    const batch = Array.from({ length: Math.min(WRITE_BATCH, FILE_COUNT - start) }, (_, at) =>
      writeFile(path.join(repository, folder, `f${String(start + at)}`), text),
    )
    await Promise.all(batch)
  }
}

/*
 * Review round 4 of #610. `--raw` on every numstat made its output about 2.5 times porcelain's,
 * with the same 5 MiB limit: Status failed at about 33,000 changed files instead of 82,000, the
 * local Status was not ok (so the default-branch gate asked to continue without checking), and
 * the counts read 0. These files fail so at a few thousand. The Working tree's untracked count
 * cannot reach the limit: it counts at most UNTRACKED_DIFF_FILE_LIMIT files, within the rows'
 * header budget.
 */
describe('Status for a change whose raw numstat passes 5 MiB', () => {
  let repository = ''

  beforeEach(async () => {
    ;({ repository } = await createRepositoryWithWorktree())
  })

  afterEach(async () => {
    await rm(repository, { recursive: true, force: true })
  })

  it(
    'counts every edited tracked file',
    async () => {
      await writeFiles(repository, 'a\n')
      await git(repository, ['add', '--all'])
      await git(repository, ['commit', '--quiet', '-m', 'Many files'])
      await writeFiles(repository, 'b\n')

      const [status, vcs] = await Promise.all([
        getGitStatus(repository).then(repositoryStatus),
        getLocalVcsStatus(repository, { resolvePushDestination: false }),
      ])

      expect([status.changedFiles.length, status.additions, status.deletions]).toEqual([
        FILE_COUNT,
        FILE_COUNT,
        FILE_COUNT,
      ])
      if (!vcs.ok) throw new Error(vcs.message)
      expect([vcs.status.workingTree.insertions, vcs.status.workingTree.deletions]).toEqual([
        FILE_COUNT,
        FILE_COUNT,
      ])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'counts every untracked file',
    async () => {
      await writeFiles(repository, 'a\n')

      const status = await getGitStatus(repository).then(repositoryStatus)

      expect([status.changedFiles.length, status.additions]).toEqual([FILE_COUNT, FILE_COUNT])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
