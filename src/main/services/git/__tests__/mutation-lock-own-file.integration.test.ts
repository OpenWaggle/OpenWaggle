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
import { ownProcessRecord } from '../process-start'

const TEST_TIMEOUT_MS = 60_000
const SHORT_WAIT_MS = 400

/** A start as another system's reader writes it, which this one cannot compare with its own. */
const READ_ANOTHER_WAY =
  process.platform === 'linux'
    ? 'Thu Jan  1 00:00:01 2026'
    : 'linux:3f2b8c1e-7a44-4d0b-9c1a-5e6f70812a9b:1'

/*
 * A lock file that names this process's number is this process's to take away: it holds its own
 * lock for the repository when it looks. The file was taken for its own only when it named the
 * same start too. A process that could not read its start wrote `{pid}`, could not remove the
 * file at its release, and read its start a minute later: the file then named "another" process
 * with this one's number, which was running, and every mutation of the repository waited its
 * whole limit for itself and was refused.
 */
describe('a Git mutation lock file that names this process', () => {
  let root = ''
  let gitDir = ''
  let lock = ''
  const events: GitMutationLockEvent[] = []

  beforeEach(async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-lock-own-')))
    const repository = path.join(root, 'repository')
    spawnSync('git', ['init', '--quiet', '-b', 'main', repository])
    gitDir = path.join(repository, '.git')
    lock = gitMutationLockFile(gitDir)
    events.length = 0
  })

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  it.each([
    ['no start, as this process writes before it can read its own', { pid: process.pid }],
    ['a start read another way', { pid: process.pid, systemStart: READ_ANOTHER_WAY }],
  ])(
    'is taken over at once when it names %s',
    async (_what, left) => {
      // This process knows its start by now, so the file does not say what it would write.
      const own = await ownProcessRecord()
      expect(own.systemStart).toEqual(expect.any(String))
      await fs.writeFile(lock, JSON.stringify(left))

      const release = await acquireGitMutationFileLock(gitDir, SHORT_WAIT_MS, {
        report: (event) => events.push(event),
      })

      expect(JSON.parse(await fs.readFile(lock, 'utf8'))).toEqual(own)
      expect(events).toEqual([
        {
          kind: 'taken-over',
          lock,
          why: 'left-by-this-process',
          holder: left,
          text: JSON.stringify(left),
        },
      ])
      await release()
      await expect(fs.access(lock)).rejects.toThrow()
    },
    TEST_TIMEOUT_MS,
  )
})
