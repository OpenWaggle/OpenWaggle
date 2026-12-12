import { type ChildProcess, spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GitMutationLockBusyError, acquireGitMutationFileLock } from '../mutation-lock-file'
import { ownProcessStart } from '../process-start'
import { startProcessHolding } from './mutation-lock-other-process.test-support'

const TEST_TIMEOUT_MS = 60_000
const WAIT_MS = 2400
const TAKE_OVER_LIMIT_MS = 30_000
/** The system is asked again a second after the first time; a look comes every 50 ms. */
const WELL_BEFORE_THE_NEXT_ASKING_MS = 750

type ChildProcesses = typeof import('node:child_process')
type FileSystem = typeof import('node:fs/promises')

/** How often the system was asked when a lock's holder started. */
const asked = vi.hoisted(() => ({ times: 0 }))

// macOS is asked by starting `ps`.
vi.mock('node:child_process', async (importOriginal) => {
  const real = await importOriginal<ChildProcesses & { readonly default: ChildProcesses }>()
  const execFile = (...call: Parameters<ChildProcesses['execFile']>) => {
    if (call[0] === '/bin/ps') asked.times += 1
    return real.execFile(...call)
  }
  return { ...real, execFile, default: { ...real.default, execFile } }
})

// Linux is asked by reading the process's own file.
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<FileSystem & { readonly default: FileSystem }>()
  const readFile = (...call: Parameters<FileSystem['readFile']>) => {
    const [file] = call
    if (typeof file === 'string' && /^\/proc\/\d+\/stat$/u.test(file)) asked.times += 1
    return real.readFile(...call)
  }
  return { ...real, readFile, default: { ...real.default, readFile } }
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
    // This process's own start is read once, the first time anything asks: not counted here.
    await ownProcessStart()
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
      const askedAt = Date.now()
      await other.kill()

      const release = await waiting
      const tookMs = Date.now() - askedAt
      await release()

      expect(tookMs).toBeLessThan(WELL_BEFORE_THE_NEXT_ASKING_MS)
    },
    TEST_TIMEOUT_MS,
  )
})
