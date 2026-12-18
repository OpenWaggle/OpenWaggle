import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it } from 'vitest'
import { PlatformServicesLive } from '../../../platform/platform-services'
import { installFakeChildProcessSpawner } from '../../../test-support/fake-child-process-spawner'
import { restoreNodePlatformServices } from '../../../test-support/platform-file-system'
import {
  parseElapsedSeconds,
  processStartCommand,
  readProcessStartTime,
  startTimeFromOutput,
} from '../node-process-start-time'

const NOW = Date.parse('2026-12-17T12:00:00.000Z')
/** PowerShell's cold start on a Windows runner takes seconds. */
const WINDOWS_TEST_TIMEOUT_MS = 30_000

afterEach(restoreNodePlatformServices)

describe("a process's start time, for the Node Host's lock (ADR 0090)", () => {
  it.each([
    ['05:07', 307],
    ['  01:05:07\n', 3907],
    ['2-01:05:07', 2 * 86_400 + 3907],
  ])("reads ps's elapsed time %j", (text, seconds) => {
    expect(parseElapsedSeconds(text)).toBe(seconds)
  })

  it.each(['', 'ps: no process', '7', '1:2:3:4'])('reads nothing from %j', (text) => {
    expect(parseElapsedSeconds(text)).toBeNull()
  })

  it('asks ps on POSIX and PowerShell on Windows, with the process id only', () => {
    expect(processStartCommand('linux', 42)).toEqual({
      command: 'ps',
      args: ['-o', 'etime=', '-p', '42'],
    })
    expect(processStartCommand('win32', 42).args.at(-1)).toBe(
      "(Get-Process -Id 42).StartTime.ToUniversalTime().ToString('o')",
    )
  })

  it('turns the output into the epoch ms the process started', () => {
    expect(startTimeFromOutput('darwin', '01:00\n', NOW)).toBe(NOW - 60_000)
    expect(startTimeFromOutput('win32', '2026-12-17T11:00:00.0000000Z\r\n', NOW)).toBe(
      NOW - 3_600_000,
    )
    expect(startTimeFromOutput('win32', 'Get-Process : Cannot find a process', NOW)).toBeNull()
  })

  // PR #640 review: an environment of LC_ALL alone dropped PATH and SystemRoot, so neither ps
  // nor PowerShell would start.
  it('keeps the inherited environment and adds only LC_ALL', async () => {
    const fake = installFakeChildProcessSpawner()

    await Effect.runPromise(
      readProcessStartTime({ platform: 'win32', pid: 42, now: Date.now }).pipe(
        Effect.provide(PlatformServicesLive),
      ),
    )

    expect(fake.spawned[0]?.command).toBe('powershell.exe')
    expect(fake.spawned[0]?.options.env).toEqual({ LC_ALL: 'C' })
    expect(fake.spawned[0]?.options.extendEnv).toBe(true)
  })

  // Runs on Windows only, where it asks the real PowerShell; macOS and Linux run the ps tests.
  it.runIf(process.platform === 'win32')(
    'reads when this process started on Windows',
    async () => {
      const started = await Effect.runPromise(
        readProcessStartTime({ platform: 'win32', pid: process.pid, now: Date.now }).pipe(
          Effect.provide(PlatformServicesLive),
        ),
      )

      expect(started).not.toBeNull()
      expect(started ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(Date.now())
    },
    WINDOWS_TEST_TIMEOUT_MS,
  )

  // Runs on macOS and Linux, where it asks the real ps. On Windows it would start PowerShell,
  // whose cold start on a CI runner can pass the 5 s bound; the Windows output is read above.
  it.skipIf(process.platform === 'win32')('reads when this process started', async () => {
    const started = await Effect.runPromise(
      readProcessStartTime({ platform: process.platform, pid: process.pid, now: Date.now }).pipe(
        Effect.provide(PlatformServicesLive),
      ),
    )

    expect(started).not.toBeNull()
    expect(started ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(Date.now())
    expect(started ?? 0).toBeGreaterThan(Date.now() - 3_600_000)
  })

  // Runs on macOS and Linux, where it asks the real ps. On Windows it would start PowerShell,
  // whose cold start on a CI runner can pass the 5 s bound; the Windows output is read above.
  it.skipIf(process.platform === 'win32')('reads nothing for a process that is gone', async () => {
    await expect(
      Effect.runPromise(
        readProcessStartTime({ platform: process.platform, pid: 2 ** 22 + 7, now: Date.now }).pipe(
          Effect.provide(PlatformServicesLive),
        ),
      ),
    ).resolves.toBeNull()
  })
})
