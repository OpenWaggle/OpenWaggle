import { describe, expect, it, vi } from 'vitest'
import { qaPortsOfProject, stopQaApp } from '../stop-electron-qa'

const PORT = 9224
const LAUNCHER_PID = 500

const lease = (overrides: { launcherPid?: number; port?: number; projectPath?: string } = {}) => ({
  directory: `/tmp/openwaggle-qa-${overrides.port ?? PORT}.lease`,
  metadata: {
    version: 1 as const,
    launcherPid: overrides.launcherPid ?? LAUNCHER_PID,
    port: overrides.port ?? PORT,
    profilePath: '/tmp/profile',
    artifactsPath: '/tmp/evidence',
    projectPath: overrides.projectPath ?? '/project',
  },
})

/** A launcher that stops when asked, and a port that closes with it, unless a case says otherwise. */
function world(input: {
  readonly leases: (ReturnType<typeof lease> | null)[]
  readonly launcherAlive?: boolean
  readonly launcherStops?: boolean
  readonly portFreeAfterStop?: boolean
}) {
  const state = { alive: input.launcherAlive ?? true, reads: 0 }
  const terminate = vi.fn(() => {
    if (input.launcherStops ?? true) state.alive = false
    return Promise.resolve()
  })
  const reap = vi.fn(() => Promise.resolve())
  return {
    terminate,
    reap,
    dependencies: {
      readLease: () => {
        const current = input.leases[Math.min(state.reads, input.leases.length - 1)] ?? null
        state.reads += 1
        return Promise.resolve(current)
      },
      isProcessAlive: () => state.alive,
      terminate,
      reap,
      isPortFree: () => Promise.resolve(!state.alive && (input.portFreeAfterStop ?? true)),
      timeoutMs: 0,
    },
  }
}

describe('stopping a hidden QA app', () => {
  it('stops the launcher, clears what it left and confirms the port is closed', async () => {
    const { dependencies, reap, terminate } = world({ leases: [lease()] })

    await expect(stopQaApp(PORT, dependencies)).resolves.toBe(
      'stopped the hidden QA app on port 9224',
    )
    expect(terminate).toHaveBeenCalledExactlyOnceWith(LAUNCHER_PID)
    expect(reap).toHaveBeenCalledExactlyOnceWith({
      leaseDirectory: '/tmp/openwaggle-qa-9224.lease',
      profilePath: '/tmp/profile',
    })
  })

  it('clears the lease of a launcher that was killed, without signalling its reused PID', async () => {
    const { dependencies, reap, terminate } = world({
      leases: [lease()],
      launcherAlive: false,
    })

    await expect(stopQaApp(PORT, dependencies)).resolves.toContain('stopped')
    expect(terminate).not.toHaveBeenCalled()
    expect(reap).toHaveBeenCalledOnce()
  })

  it('reports a free port with no lease as nothing to stop', async () => {
    const { dependencies, terminate } = world({ leases: [null], launcherAlive: false })

    await expect(stopQaApp(PORT, dependencies)).resolves.toBe('nothing runs on port 9224')
    expect(terminate).not.toHaveBeenCalled()
  })

  it.each([
    {
      name: 'a port in use that no launcher holds',
      input: { leases: [null] },
      message: 'Port 9224 is in use, but no hidden QA launcher holds it.',
    },
    {
      name: 'a launcher that does not stop',
      input: { leases: [lease()], launcherStops: false },
      message: 'Launcher PID 500 on port 9224 did not stop.',
    },
    {
      name: 'an Electron app that outlived its launcher',
      input: { leases: [lease(), null], portFreeAfterStop: false },
      message: 'port 9224 is still in use: its Electron app outlived it.',
    },
  ])('fails on $name', async ({ input, message }) => {
    await expect(stopQaApp(PORT, world(input).dependencies)).rejects.toThrow(message)
  })

  it('succeeds when another launcher took the port right after the stop', async () => {
    const { dependencies } = world({
      leases: [lease(), lease({ launcherPid: 900 })],
      portFreeAfterStop: false,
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
