import { describe, expect, it, vi } from 'vitest'
import { QaSlotBusyError } from '../electron-qa-lease'
import { qaPortsOfProject, stopQaApp } from '../stop-electron-qa'

const PORT = 9224
const LAUNCHER_PID = 500

const lease = (
  overrides: {
    launcherPid?: number
    port?: number
    profilePath?: string
    projectPath?: string
  } = {},
) => ({
  directory: `/tmp/openwaggle-qa-${overrides.port ?? PORT}.lease`,
  metadata: {
    version: 1 as const,
    launcherPid: overrides.launcherPid ?? LAUNCHER_PID,
    port: overrides.port ?? PORT,
    profilePath: overrides.profilePath ?? '/tmp/profile',
    artifactsPath: '/tmp/evidence',
    projectPath: overrides.projectPath ?? '/project',
  },
})

/**
 * A port with a lease whose PID is alive. By default a launcher has it: it takes the stop request,
 * releases its lease and closes the port. A case says what differs.
 */
function world(
  input: {
    /** The PID the lease names is alive. */
    readonly pidAlive?: boolean
    /** Something takes the stop request, as only a launcher does. */
    readonly answers?: boolean
    /** The launcher that took the request goes on to release its lease. */
    readonly releases?: boolean
    readonly portCloses?: boolean
    /** The lease another launcher holds on the port once this one's is gone. */
    readonly successor?: ReturnType<typeof lease>
    readonly reapError?: Error
  } = {},
) {
  const state = { requested: false, taken: false, leaseGone: false }
  const releaseLease = () => {
    state.leaseGone = true
  }
  const requestStop = vi.fn(() => {
    state.requested = true
    if (input.answers ?? true) {
      state.taken = true
      if (input.releases ?? true) releaseLease()
    }
    return Promise.resolve(true)
  })
  const reap = vi.fn(() => {
    if (input.reapError !== undefined) return Promise.reject(input.reapError)
    releaseLease()
    return Promise.resolve()
  })
  return {
    requestStop,
    reap,
    dependencies: {
      readLease: () => Promise.resolve(state.leaseGone ? (input.successor ?? null) : lease()),
      isProcessAlive: () => input.pidAlive ?? true,
      requestStop,
      isRequestPending: () => Promise.resolve(state.requested && !state.taken),
      reap,
      isPortFree: () => Promise.resolve(state.leaseGone && (input.portCloses ?? true)),
      timeoutMs: 0,
      acknowledgeTimeoutMs: 0,
      watchdogHeadStartMs: 0,
    },
  }
}

describe('stopping a hidden QA app', () => {
  it('asks the launcher to stop, clears what it left and confirms the port is closed', async () => {
    const { dependencies, reap, requestStop } = world()

    await expect(stopQaApp(PORT, dependencies)).resolves.toBe(
      'stopped the hidden QA app on port 9224',
    )
    // The request names the lease by its profile, so a launcher that took the port since ignores it.
    expect(requestStop).toHaveBeenCalledExactlyOnceWith(
      '/tmp/openwaggle-qa-9224.lease',
      '/tmp/profile',
    )
    expect(reap).toHaveBeenCalledExactlyOnceWith({
      leaseDirectory: '/tmp/openwaggle-qa-9224.lease',
      profilePath: '/tmp/profile',
    })
  })

  it('clears the lease of a launcher that was killed', async () => {
    const { dependencies, reap, requestStop } = world({ pidAlive: false })

    await expect(stopQaApp(PORT, dependencies)).resolves.toContain('stopped')
    expect(requestStop).not.toHaveBeenCalled()
    expect(reap).toHaveBeenCalledOnce()
  })

  it('lets the watchdog of a killed launcher stop the app before clearing its lease', async () => {
    // The watchdog holds the Electron PID; a lease cleared first would send it away.
    const { dependencies, reap } = world({ pidAlive: false })
    const state = { reads: 0 }
    const WATCHDOG_REAPS_AT_READ = 3
    const readLease = () => {
      state.reads += 1
      return Promise.resolve(state.reads >= WATCHDOG_REAPS_AT_READ ? null : lease())
    }
    const readsWhenReaped: number[] = []
    reap.mockImplementation(() => {
      readsWhenReaped.push(state.reads)
      return Promise.resolve()
    })

    await stopQaApp(PORT, {
      ...dependencies,
      readLease,
      isPortFree: () => Promise.resolve(true),
      watchdogHeadStartMs: 5_000,
    })

    expect(readsWhenReaped).toEqual([WATCHDOG_REAPS_AT_READ])
  })

  it('removes a lease whose PID is another process now, which never answers', async () => {
    // After a reboot, or a killed launcher, the lease's PID can be alive as something unrelated.
    const { dependencies, reap } = world({ answers: false })

    await expect(stopQaApp(PORT, dependencies)).resolves.toBe(
      'removed an abandoned lease on port 9224: PID 500 did not answer as its launcher',
    )
    expect(reap).toHaveBeenCalledOnce()
  })

  it('reports a free port with no lease as nothing to stop', async () => {
    const dependencies = {
      ...world().dependencies,
      readLease: () => Promise.resolve(null),
      isPortFree: () => Promise.resolve(true),
    }

    await expect(stopQaApp(PORT, dependencies)).resolves.toBe('nothing runs on port 9224')
  })

  it('fails on a port in use that no launcher holds', async () => {
    const dependencies = { ...world().dependencies, readLease: () => Promise.resolve(null) }

    await expect(stopQaApp(PORT, dependencies)).rejects.toThrow(
      'Port 9224 is in use, but no hidden QA launcher holds it.',
    )
  })

  it.each([
    {
      name: 'a launcher that took the request and does not stop',
      input: { releases: false },
      message: 'Launcher PID 500 on port 9224 did not stop.',
    },
    {
      name: 'an Electron app that outlived its launcher',
      input: { portCloses: false },
      message: 'port 9224 is still in use: its Electron app outlived it.',
    },
    {
      name: 'a port still in use after an abandoned lease was removed',
      input: { answers: false, portCloses: false },
      message: 'PID 500 did not answer as the launcher of port 9224',
    },
    {
      name: 'a cleanup that fails',
      input: { reapError: new Error('the Session Host would not stop') },
      message: 'the Session Host would not stop',
    },
  ])('fails on $name', async ({ input, message }) => {
    await expect(stopQaApp(PORT, world(input).dependencies)).rejects.toThrow(message)
  })

  it('succeeds when another launcher took the port right after the stop', async () => {
    // The cleanup finds the new launcher's lease, which is not this stop's to remove.
    const { dependencies } = world({
      successor: lease({ launcherPid: 900, profilePath: '/tmp/next-profile' }),
      portCloses: false,
      reapError: new QaSlotBusyError('Hidden Electron QA is already owned by launcher PID 900.'),
    })

    await expect(stopQaApp(PORT, dependencies)).resolves.toBe(
      'stopped the hidden QA app on port 9224; launcher PID 900 took the port since',
    )
  })

  it('finds only the apps started from this checkout', async () => {
    const leases = new Map([
      [9223, lease({ port: 9223, projectPath: '/project' })],
      [9224, lease({ port: 9224, projectPath: '/other-worktree' })],
    ])

    await expect(
      qaPortsOfProject('/project', [9223, 9224, 9225], (port) =>
        Promise.resolve(leases.get(port) ?? null),
      ),
    ).resolves.toEqual([9223])
  })
})
