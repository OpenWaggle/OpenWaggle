import { describe, expect, it, vi } from 'vitest'
import { parseQaWatchdogJob, watchQaLauncherExit } from '../electron-qa-watchdog'

const JOB = {
  launcherPid: 500,
  electronPid: 600,
  port: 9224,
  logPath: '/tmp/evidence/watchdog.log',
}

const lease = (launcherPid: number) => ({
  directory: '/tmp/openwaggle-qa-9224.lease',
  metadata: {
    version: 1 as const,
    launcherPid,
    port: 9224,
    profilePath: '/tmp/profile',
    artifactsPath: '/tmp/evidence',
    projectPath: '/project',
  },
})

/** A launcher that dies after `pollsAlive` checks, leaving `leftBehind` as the port's lease. */
function afterLauncherDies(leftBehind: ReturnType<typeof lease> | null, pollsAlive = 0) {
  const state = { polls: 0 }
  const reap = vi.fn(() => Promise.resolve())
  const wait = vi.fn(() => Promise.resolve())
  return {
    reap,
    wait,
    dependencies: {
      isProcessAlive: () => {
        state.polls += 1
        return state.polls <= pollsAlive
      },
      wait,
      readLease: () => Promise.resolve(leftBehind),
      reap,
    },
  }
}

describe('Electron QA watchdog', () => {
  it('does nothing while the launcher lives', async () => {
    const { dependencies, reap, wait } = afterLauncherDies(null, 3)

    await watchQaLauncherExit(JOB, dependencies)

    expect(wait).toHaveBeenCalledTimes(3)
    expect(reap).not.toHaveBeenCalled()
  })

  it.each([
    { name: 'released its lease', leftBehind: null },
    // The port was free again, so the next launcher took it before the watchdog looked.
    { name: 'was replaced on the port by another launcher', leftBehind: lease(900) },
  ])('leaves the app alone when the launcher $name', async ({ leftBehind }) => {
    const { dependencies, reap } = afterLauncherDies(leftBehind)

    await expect(watchQaLauncherExit(JOB, dependencies)).resolves.toBe('released')
    expect(reap).not.toHaveBeenCalled()
  })

  it('stops the app of a launcher that died still holding its lease', async () => {
    // What SIGKILL leaves: no handler ran, so the lease, profile, app and Host are all still there.
    const { dependencies, reap } = afterLauncherDies(lease(JOB.launcherPid))

    await expect(watchQaLauncherExit(JOB, dependencies)).resolves.toBe('reaped')
    expect(reap).toHaveBeenCalledExactlyOnceWith({
      leaseDirectory: '/tmp/openwaggle-qa-9224.lease',
      profilePath: '/tmp/profile',
      electronPid: 600,
    })
  })

  it('reads its job from the launcher', () => {
    expect(parseQaWatchdogJob(JSON.stringify(JOB))).toEqual(JOB)
  })

  it.each([
    { name: 'no argument', argument: undefined },
    { name: 'a missing field', argument: JSON.stringify({ launcherPid: 500, port: 9224 }) },
    { name: 'a PID that is not a process', argument: JSON.stringify({ ...JOB, electronPid: 0 }) },
    { name: 'a PID given as text', argument: JSON.stringify({ ...JOB, launcherPid: '500' }) },
  ])('refuses a job with $name', ({ argument }) => {
    expect(() => parseQaWatchdogJob(argument)).toThrow('QA watchdog')
  })
})
