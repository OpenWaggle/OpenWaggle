import { spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  acquireGitMutationFileLock,
  type GitMutationLockEvent,
  gitMutationLockFile,
} from '../mutation-lock-file'

const TEST_TIMEOUT_MS = 60_000
const SHORT_WAIT_MS = 400

/*
 * A folder without a `HEAD` is no Git directory, and a mutation there runs without the lock. The
 * look followed links: a repository whose HEAD is a link to its branch (`core.preferSymlinkRefs`)
 * with no commit yet, so the link leads nowhere, was taken for no repository, and its mutations
 * ran without the lock between OpenWaggle processes.
 */
describe('the Git mutation lock of a repository whose HEAD is a link', () => {
  let root = ''
  let gitDir = ''
  const events: GitMutationLockEvent[] = []

  beforeEach(async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-lock-link-')))
    const repository = path.join(root, 'repository')
    spawnSync('git', ['init', '--quiet', '-b', 'main', repository])
    gitDir = path.join(repository, '.git')
    events.length = 0
  })

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  it(
    'is taken while the branch the link names has no commit yet',
    async () => {
      // As core.preferSymlinkRefs writes it, made by hand: Git has nominated the setting for removal.
      await fs.rm(path.join(gitDir, 'HEAD'))
      await fs.symlink('refs/heads/main', path.join(gitDir, 'HEAD'))
      await expect(fs.access(path.join(gitDir, 'HEAD'))).rejects.toThrow('ENOENT')

      const release = await acquireGitMutationFileLock(gitDir, SHORT_WAIT_MS, {
        report: (event) => events.push(event),
      })

      const written = JSON.parse(await fs.readFile(gitMutationLockFile(gitDir), 'utf8'))
      expect(written).toMatchObject({ pid: process.pid })
      expect(events).toEqual([])
      await release()
    },
    TEST_TIMEOUT_MS,
  )
})
