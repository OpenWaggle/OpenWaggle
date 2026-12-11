import { type ChildProcess, spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GitMutationLockBusyError, acquireGitMutationFileLock } from '../mutation-lock-file'
import { startProcessHolding } from './mutation-lock-other-process.test-support'

const TEST_TIMEOUT_MS = 60_000
const WAIT_MS = 2400
const TAKE_OVER_LIMIT_MS = 30_000

/** How often the system was asked when a lock's holder started. */
const asked = vi.hoisted(() => ({ times: 0 }))

vi.mock('../process-start', async (importOriginal) => {
  const real = await importOriginal<typeof import('../process-start')>()
  return {
    ...real,
    isSameProcessRunning: (writer: Parameters<typeof real.isSameProcessRunning>[0]) => {
      asked.times += 1
      return real.isSameProcessRunning(writer)
    },
  }
})

/*
 * A mutation that waits for another process looks at the lock file every 50 ms. Each look also
 * asked the system when the holder started, which starts `ps` where there is no cheaper way:
 * about twenty a second, for as long as a commit's hooks run in the other process.
 */
describe('a wait for the Git mutation lock of another process', () => {
  let root = ''
  let gitDir = ''
  const children: ChildProcess[] = []

  beforeEach(async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-lock-poll-')))
    spawnSync('git', ['init', '--quiet', '-b', 'main', path.join(root, 'repository')])
    gitDir = path.join(root, 'repository', '.git')
    asked.times = 0
  })

  afterEach(async () => {
    for (const child of children.splice(0)) child.kill('SIGKILL')
    await fs.rm(root, { recursive: true, force: true })
  })

  async function anotherProcessHolding() {
    const other = await startProcessHolding(gitDir)
    children.push(other.child)
    return other
  }

  it(
    'asks the system when the holder started about once a second, not at every look',
    async () => {
      await anotherProcessHolding()

      await expect(acquireGitMutationFileLock(gitDir, WAIT_MS)).rejects.toBeInstanceOf(
        GitMutationLockBusyError,
      )

      // Once at the first look and once for each second after it; every look made it about 48.
      expect(asked.times).toBeGreaterThanOrEqual(2)
      expect(asked.times).toBeLessThanOrEqual(4)
    },
    TEST_TIMEOUT_MS,
  )

  // Whether a process has the holder's number is still asked at every look.
  it(
    'takes the lock over when the holder has ended, without waiting for the next asking',
    async () => {
      const other = await anotherProcessHolding()
      const waiting = acquireGitMutationFileLock(gitDir, TAKE_OVER_LIMIT_MS)
      await vi.waitFor(() => expect(asked.times).toBe(1))
      // The next asking is a second away, and the holder ends before it.
      await other.kill()

      const release = await waiting
      const askedBeforeItWasTaken = asked.times
      await release()

      expect(askedBeforeItWasTaken).toBe(1)
    },
    TEST_TIMEOUT_MS,
  )
})
