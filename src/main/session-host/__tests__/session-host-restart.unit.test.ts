import type { UserLookupResult } from '@shared/domain/stale-session-host'
import { describe, expect, it, vi } from 'vitest'
import type { SessionHostProcessRecord } from '../session-host-process-record'
import {
  type InspectedSessionHost,
  restartSessionHost,
  SESSION_HOST_RESTART_EXIT_WAIT_MS,
  type SessionHostRestartDependencies,
} from '../session-host-restart'

const STARTED_AT = 1_700_000_000_000

interface FakeHost {
  instance: string
  processId: number
  /** Exits when asked to stop. */
  exitsOnStop: boolean
  /** Answers its status and the stop. */
  answers: boolean
  lookup: UserLookupResult
  activeRuns: number | null
}

/** What `inspect` finds of the fake Host. */
function inspectHost(host: FakeHost | null, upgradePending: boolean) {
  const notRunning: InspectedSessionHost = { state: 'not-running' }
  if (!host) return notRunning
  if (upgradePending && host.instance === 'host-old') {
    const pending: InspectedSessionHost = {
      state: 'upgrade-pending',
      hostInstanceId: host.instance,
      blockingRuns: host.activeRuns ?? 0,
    }
    return pending
  }
  const running: InspectedSessionHost = host.answers
    ? {
        state: 'running',
        status: {
          hostInstanceId: host.instance,
          processId: host.processId,
          userLookup: host.lookup,
          activeRuns: host.activeRuns,
          runningActions: 0,
        },
      }
    : { state: 'unresponsive' }
  return running
}

/**
 * A fake world: at most one Host process, its record and the ownership lock it holds. Killing it
 * or a stop it obeys frees the lock; `start` launches a new Host unless another client did first.
 */
function fakeWorld(
  initial: Partial<FakeHost> | null,
  options: {
    readonly ownLookup?: UserLookupResult
    readonly record?: 'own' | 'none' | 'reused'
    readonly lockHeld?: boolean
    readonly upgradePending?: boolean
    readonly anotherClientStartsFirst?: boolean
    readonly confirm?: boolean
    readonly restartService?: boolean
  } = {},
) {
  let clock = 0
  let host: FakeHost | null = initial
    ? {
        instance: 'host-old',
        processId: 4242,
        exitsOnStop: true,
        answers: true,
        lookup: 'failed',
        activeRuns: 0,
        ...initial,
      }
    : null
  const recorded: SessionHostProcessRecord | null =
    options.record === 'none' || !initial
      ? null
      : { processId: 4242, processStartedAt: STARTED_AT, hostInstanceId: 'host-old' }
  const startHost = (instance: string, processId: number) => {
    host = {
      instance,
      processId,
      exitsOnStop: true,
      answers: true,
      lookup: 'ok',
      activeRuns: 0,
    }
    return instance
  }
  const calls = {
    confirmRuns: vi.fn(async (_activeRuns: number | null) => options.confirm ?? true),
    requestStop: vi.fn(),
    kill: vi.fn(),
    start: vi.fn(),
    restartService: vi.fn(),
  }
  const inspect = async () => inspectHost(host, options.upgradePending === true)
  const dependencies: SessionHostRestartDependencies = {
    lookUpOwnUser: async () => options.ownLookup ?? 'ok',
    inspect,
    confirmRuns: calls.confirmRuns,
    requestStop: async () => {
      calls.requestStop()
      if (!host) throw Object.assign(new Error('gone'), { gone: true })
      if (!host.answers) throw new Error('timed out')
      const stopping = { hostInstanceId: host.instance, processId: host.processId }
      if (host.exitsOnStop) host = null
      return stopping
    },
    isHostGone: (error) => typeof error === 'object' && error !== null && 'gone' in error,
    release: {
      probe: async () =>
        host ? { state: 'running', hostInstanceId: host.instance } : { state: 'not-running' },
      processExists: (processId) => host?.processId === processId,
    },
    kill: {
      readProcessRecord: async () => recorded,
      readProcessStartTime: async () =>
        options.record === 'reused' ? STARTED_AT + 60_000 : STARTED_AT + 500,
      isOwnershipLockHeld: () => (options.lockHeld ?? true) && host !== null,
      kill: (processId) => {
        calls.kill(processId)
        if (host?.processId === processId) host = null
      },
    },
    start: async () => {
      calls.start()
      if (options.anotherClientStartsFirst) return startHost('host-other-client', 7000)
      return host?.instance ?? startHost('host-new', 5000)
    },
    now: () => clock,
    wait: async (milliseconds) => {
      clock += milliseconds
    },
    ...(options.restartService
      ? {
          restartService: async () => {
            calls.restartService()
            host = null
            startHost('host-service', 6000)
            return undefined
          },
        }
      : {}),
  }
  return { dependencies, calls, elapsed: () => clock }
}

describe('restartSessionHost (ADR 0109)', () => {
  it('stops a Host that exits cleanly and starts a fresh one', async () => {
    const world = fakeWorld({})
    await expect(restartSessionHost(world.dependencies)).resolves.toEqual({
      state: 'restarted',
      previousHostInstanceId: 'host-old',
      hostInstanceId: 'host-new',
      killed: false,
      stoppedRuns: 0,
      hostUserLookup: 'ok',
    })
    expect(world.calls.confirmRuns).not.toHaveBeenCalled()
    expect(world.calls.kill).not.toHaveBeenCalled()
  })

  it('kills a Host that has not exited 20 seconds after the stop', async () => {
    const world = fakeWorld({ exitsOnStop: false })
    await expect(restartSessionHost(world.dependencies)).resolves.toMatchObject({
      state: 'restarted',
      killed: true,
      hostInstanceId: 'host-new',
    })
    expect(world.calls.kill).toHaveBeenCalledWith(4242)
    expect(world.elapsed()).toBeGreaterThanOrEqual(SESSION_HOST_RESTART_EXIT_WAIT_MS)
  })

  it.each([
    ['a reused process id', { record: 'reused' }, 'process-id-reused'],
    ['no process record', { record: 'none' }, 'no-record'],
  ] as const)('refuses to kill with %s', async (_label, options, reason) => {
    const world = fakeWorld({ exitsOnStop: false }, options)
    await expect(restartSessionHost(world.dependencies)).resolves.toEqual({
      state: 'kill-refused',
      reason,
    })
    expect(world.calls.kill).not.toHaveBeenCalled()
    expect(world.calls.start).not.toHaveBeenCalled()
  })

  it('starts without a kill when the old process stays after it gave up the profile', async () => {
    const world = fakeWorld({ exitsOnStop: false }, { lockHeld: false, record: 'none' })
    await restartSessionHost(world.dependencies)
    expect(world.calls.kill).not.toHaveBeenCalled()
    expect(world.calls.start).toHaveBeenCalledOnce()
  })

  it('asks first about active Runs and stops nothing when cancelled', async () => {
    const world = fakeWorld({ activeRuns: 2 }, { confirm: false })
    await expect(restartSessionHost(world.dependencies)).resolves.toEqual({
      state: 'cancelled',
      activeRuns: 2,
    })
    expect(world.calls.confirmRuns).toHaveBeenCalledWith(2)
    expect(world.calls.requestStop).not.toHaveBeenCalled()
  })

  it('reports the Runs it stopped once confirmed', async () => {
    const world = fakeWorld({ activeRuns: 2 })
    await expect(restartSessionHost(world.dependencies)).resolves.toMatchObject({
      state: 'restarted',
      stoppedRuns: 2,
    })
  })

  it('asks about unknown Runs and kills an unresponsive Host by its record', async () => {
    const world = fakeWorld({ answers: false, exitsOnStop: false })
    await expect(restartSessionHost(world.dependencies)).resolves.toMatchObject({
      state: 'restarted',
      previousHostInstanceId: 'host-old',
      killed: true,
      stoppedRuns: null,
    })
    expect(world.calls.confirmRuns).toHaveBeenCalledWith(null)
    expect(world.calls.kill).toHaveBeenCalledWith(4242)
  })

  it('refuses to kill an unresponsive Host without a record', async () => {
    const world = fakeWorld({ answers: false, exitsOnStop: false }, { record: 'none' })
    await expect(restartSessionHost(world.dependencies)).resolves.toEqual({
      state: 'kill-refused',
      reason: 'no-record',
    })
  })

  it('kills an older Host handing over only with its record', async () => {
    const recorded = fakeWorld({ exitsOnStop: false }, { upgradePending: true })
    await expect(restartSessionHost(recorded.dependencies)).resolves.toMatchObject({
      state: 'restarted',
      killed: true,
    })
    // An older Host has no restart stop.
    expect(recorded.calls.requestStop).not.toHaveBeenCalled()

    const unrecorded = fakeWorld({ exitsOnStop: false }, { upgradePending: true, record: 'none' })
    await expect(restartSessionHost(unrecorded.dependencies)).resolves.toEqual({
      state: 'kill-refused',
      reason: 'no-record',
    })
  })

  it('attaches to the Host another client started first', async () => {
    const world = fakeWorld({}, { anotherClientStartsFirst: true })
    await expect(restartSessionHost(world.dependencies)).resolves.toMatchObject({
      state: 'restarted',
      hostInstanceId: 'host-other-client',
    })
  })

  it('reports a Host that answers as the old instance afterwards', async () => {
    const world = fakeWorld({ exitsOnStop: false })
    // The kill "succeeds", yet starting attaches to the same old instance.
    world.dependencies = {
      ...world.dependencies,
      kill: { ...world.dependencies.kill, kill: () => undefined },
      release: { ...world.dependencies.release, processExists: () => false },
      start: async () => 'host-old',
    }
    await expect(restartSessionHost(world.dependencies)).resolves.toEqual({
      state: 'not-replaced',
      hostInstanceId: 'host-old',
    })
  })

  it('lets systemd restart a service Host instead of killing it', async () => {
    const world = fakeWorld({ exitsOnStop: false }, { restartService: true })
    await expect(restartSessionHost(world.dependencies)).resolves.toMatchObject({
      state: 'restarted',
      hostInstanceId: 'host-service',
      killed: false,
    })
    expect(world.calls.restartService).toHaveBeenCalledOnce()
    expect(world.calls.kill).not.toHaveBeenCalled()
    expect(world.calls.start).not.toHaveBeenCalled()
  })

  it('starts a Host when none runs', async () => {
    const world = fakeWorld(null)
    await expect(restartSessionHost(world.dependencies)).resolves.toEqual({
      state: 'started',
      hostInstanceId: 'host-new',
      hostUserLookup: 'ok',
    })
    expect(world.calls.requestStop).not.toHaveBeenCalled()
  })

  it('reports a start that fails', async () => {
    const world = fakeWorld(null)
    world.dependencies = {
      ...world.dependencies,
      start: async () => {
        throw new Error('no space left')
      },
    }
    await expect(restartSessionHost(world.dependencies)).resolves.toEqual({
      state: 'start-failed',
      detail: 'no space left',
    })
  })

  it('does nothing from a shell of an ended login', async () => {
    const world = fakeWorld({}, { ownLookup: 'failed' })
    await expect(restartSessionHost(world.dependencies)).resolves.toEqual({
      state: 'own-login-ended',
    })
    expect(world.calls.requestStop).not.toHaveBeenCalled()
    expect(world.calls.start).not.toHaveBeenCalled()
  })
})
