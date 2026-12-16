import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  parseQaWatchdogJob,
  qaLauncherHoldsLease,
  startQaWatchdog,
  watchQaLauncherExit,
} from '../electron-qa-watchdog'

const JOB = {
  launcherPid: 500,
  electronPid: 600,
  port: 9224,
  leaseDirectory: '/tmp/openwaggle-qa-9224.lease',
  profilePath: '/tmp/profile',
  logPath: '/tmp/evidence/watchdog.log',
}

/**
 * A launcher whose PID stays alive for `pollsAlive` checks and that holds its lease for
 * `pollsHoldingLease` checks.
 */
function launcher(input: { readonly pollsAlive: number; readonly pollsHoldingLease: number }) {
  const state = { aliveChecks: 0, leaseChecks: 0 }
  const reap = vi.fn(() => Promise.resolve())
  const wait = vi.fn(() => Promise.resolve())
  return {
    reap,
    wait,
    dependencies: {
      isProcessAlive: () => {
        state.aliveChecks += 1
        return state.aliveChecks <= input.pollsAlive
      },
      wait,
      holdsLease: () => {
        state.leaseChecks += 1
        return Promise.resolve(state.leaseChecks <= input.pollsHoldingLease)
      },
      reap,
    },
  }
}

const ALWAYS = Number.POSITIVE_INFINITY

describe('Electron QA watchdog', () => {
  it('does nothing while the launcher lives and holds its lease', async () => {
    const { dependencies, reap, wait } = launcher({ pollsAlive: 3, pollsHoldingLease: 3 })

    await expect(watchQaLauncherExit(JOB, dependencies)).resolves.toBe('released')
    expect(wait).toHaveBeenCalledTimes(3)
    expect(reap).not.toHaveBeenCalled()
  })

  it('leaves the app alone when the launcher released its lease and exited', async () => {
    const { dependencies, reap } = launcher({ pollsAlive: 0, pollsHoldingLease: 0 })

    await expect(watchQaLauncherExit(JOB, dependencies)).resolves.toBe('released')
    expect(reap).not.toHaveBeenCalled()
  })

  it('stops watching a PID that outlives the lease, which is another process by then', async () => {
    const { dependencies, reap, wait } = launcher({ pollsAlive: ALWAYS, pollsHoldingLease: 2 })

    await expect(watchQaLauncherExit(JOB, dependencies)).resolves.toBe('released')
    expect(wait).toHaveBeenCalledTimes(2)
    expect(reap).not.toHaveBeenCalled()
  })

  it('stops the app of a launcher that died still holding its lease', async () => {
    // What SIGKILL leaves: no handler ran, so the lease, profile, app and Host are all still there.
    const { dependencies, reap } = launcher({ pollsAlive: 1, pollsHoldingLease: ALWAYS })

    await expect(watchQaLauncherExit(JOB, dependencies)).resolves.toBe('reaped')
    expect(reap).toHaveBeenCalledExactlyOnceWith({
      leaseDirectory: '/tmp/openwaggle-qa-9224.lease',
      profilePath: '/tmp/profile',
      electronPid: 600,
    })
  })

  it("knows its launcher's lease from one another launcher took on the same port", async () => {
    const leaseDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-qa-watchdog-'))
    const job = { ...JOB, leaseDirectory }
    const writeLease = (profilePath: string) =>
      fs.writeFile(path.join(leaseDirectory, 'metadata.json'), JSON.stringify({ profilePath }))
    try {
      await writeLease(JOB.profilePath)
      await expect(qaLauncherHoldsLease(job)).resolves.toBe(true)
      await writeLease('/tmp/next-profile')
      await expect(qaLauncherHoldsLease(job)).resolves.toBe(false)
      await fs.rm(leaseDirectory, { recursive: true })
      await expect(qaLauncherHoldsLease(job)).resolves.toBe(false)
    } finally {
      await fs.rm(leaseDirectory, { force: true, recursive: true })
    }
  })

  it('reports a watchdog that could not start instead of crashing the launcher', async () => {
    const lease = {
      directory: JOB.leaseDirectory,
      metadata: {
        version: 1 as const,
        launcherPid: JOB.launcherPid,
        port: JOB.port,
        profilePath: JOB.profilePath,
        artifactsPath: '/tmp/evidence',
        projectPath: '/project',
      },
    }

    const error = await new Promise<Error>((resolve) => {
      startQaWatchdog(lease, JOB.electronPid, resolve, '/nonexistent/openwaggle-qa-runtime')
    })

    expect(error.message).toContain('ENOENT')
  })

  it('reads its job from the launcher', () => {
    expect(parseQaWatchdogJob(JSON.stringify(JOB))).toEqual(JOB)
  })

  it.each([
    { name: 'no argument', argument: undefined },
    { name: 'a missing field', argument: JSON.stringify({ launcherPid: 500, port: 9224 }) },
    { name: 'a PID that is not a process', argument: JSON.stringify({ ...JOB, electronPid: 0 }) },
    { name: 'a PID given as text', argument: JSON.stringify({ ...JOB, launcherPid: '500' }) },
    { name: 'no lease to watch', argument: JSON.stringify({ ...JOB, leaseDirectory: undefined }) },
  ])('refuses a job with $name', ({ argument }) => {
    expect(() => parseQaWatchdogJob(argument)).toThrow('QA watchdog')
  })
})
