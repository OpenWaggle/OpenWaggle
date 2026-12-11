import { type ChildProcess, spawn } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'
import { CHILD_SCRIPT } from '../../../test-support/script-fixtures'
import {
  askWindowsProcessStart,
  isSameProcessRunning,
  ownProcessStart,
  readProcessStart,
} from '../process-start'
import { anotherStartThan, SYSTEM_START_SHAPE } from './process-start.test-support'

const TEST_TIMEOUT_MS = 90_000

/*
 * The system's word on when a process started, read on the system the tests run on: a count of
 * ticks and the machine's start on Linux, where the time `ps` prints moves with the wall clock,
 * and that time elsewhere.
 */
describe('when a running process started', () => {
  const children: ChildProcess[] = []

  afterEach(() => {
    for (const child of children.splice(0)) child.kill('SIGKILL')
  })

  /** Another process, running until the test ends. */
  async function anotherProcess() {
    const child = spawn(process.execPath, [CHILD_SCRIPT.stayAlive, 'started'], {
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    children.push(child)
    await new Promise<void>((resolve) => {
      child.stdout.once('data', () => resolve())
    })
    return child.pid ?? 0
  }

  /*
   * Runs on Windows only, in the Windows Native Helpers lane: the one place the reader's helper
   * really starts. When no start is read, the failure shows everything Windows PowerShell did
   * (its path, how long it took, what it printed, its error and how it ended).
   */
  it.runIf(process.platform === 'win32')(
    'is answered by Windows PowerShell, for this process and for another',
    async () => {
      const own = await askWindowsProcessStart(process.pid)
      expect(own, JSON.stringify(own)).toMatchObject({
        start: expect.stringMatching(SYSTEM_START_SHAPE),
        failure: null,
      })

      const other = await askWindowsProcessStart(await anotherProcess())
      expect(other, JSON.stringify(other)).toMatchObject({
        start: expect.stringMatching(SYSTEM_START_SHAPE),
        failure: null,
      })
      expect(other.start).not.toBe(own.start)
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'reads in the form this system keeps, and the same each time it is asked',
    async () => {
      const first = await readProcessStart(process.pid)

      expect(first).toMatch(SYSTEM_START_SHAPE)
      await expect(readProcessStart(process.pid)).resolves.toBe(first)
      await expect(ownProcessStart()).resolves.toBe(first)
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'is read for another process too, and is unknown once that process has ended',
    async () => {
      const pid = await anotherProcess()
      const started = await readProcessStart(pid)
      expect(started).toMatch(SYSTEM_START_SHAPE)
      await expect(isSameProcessRunning({ pid, systemStart: started ?? '' })).resolves.toBe(true)

      const child = children[0]
      await new Promise<void>((resolve) => {
        child?.once('exit', () => resolve())
        child?.kill('SIGKILL')
      })

      await expect(readProcessStart(pid)).resolves.toBeNull()
      await expect(isSameProcessRunning({ pid, systemStart: started ?? '' })).resolves.toBe(false)
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'tells a running process from an earlier one that had its number',
    async () => {
      const pid = await anotherProcess()
      const started = await readProcessStart(pid)

      await expect(
        isSameProcessRunning({ pid, systemStart: anotherStartThan(started) }),
      ).resolves.toBe(false)
    },
    TEST_TIMEOUT_MS,
  )

  // An OpenWaggle that read the start another way wrote something this one cannot compare.
  it(
    'goes by the number alone for a start that was read another way',
    async () => {
      const pid = await anotherProcess()
      const readAnotherWay =
        process.platform === 'linux'
          ? 'Thu Jan  1 00:00:01 2026'
          : 'linux:3f2b8c1e-7a44-4d0b-9c1a-5e6f70812a9b:1'

      await expect(isSameProcessRunning({ pid, systemStart: readAnotherWay })).resolves.toBe(true)
    },
    TEST_TIMEOUT_MS,
  )
})
