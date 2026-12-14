import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { SESSION_FOLDER_MISSING_MESSAGE } from '@shared/domain/session-worktree-messages'
import { afterEach, describe, expect, it } from 'vitest'
import { getGitStatus } from '../status-service'
import { createRepositoryWithWorktree } from './commit.test-harness'

const REAL_GIT_TEST_TIMEOUT_MS = 60_000
let plainFolder: string | null = null

afterEach(async () => {
  if (plainFolder !== null) await rm(plainFolder, { recursive: true, force: true })
  plainFolder = null
})

/*
 * QA round 20: with a Session worktree removed outside OpenWaggle, every Status read was a
 * refusal the window logged ("Selected folder is not a Git repository."). The Changes header
 * shows "Git unavailable" from either answer; only a failed read of a real tree still throws.
 */
describe('Status of a folder Git cannot read', () => {
  it(
    'answers a worktree removed outside OpenWaggle as a missing folder',
    async () => {
      const { worktree } = await createRepositoryWithWorktree()
      await rm(worktree, { recursive: true, force: true })

      await expect(getGitStatus(worktree)).resolves.toEqual({
        unavailable: 'folder-missing',
        message: SESSION_FOLDER_MISSING_MESSAGE,
      })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'answers a folder outside any repository as not a Git repository',
    async () => {
      plainFolder = await mkdtemp(path.join(tmpdir(), 'openwaggle-status-plain-'))

      await expect(getGitStatus(plainFolder)).resolves.toEqual({
        unavailable: 'not-git-repo',
        message: 'Selected folder is not a Git repository.',
      })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
