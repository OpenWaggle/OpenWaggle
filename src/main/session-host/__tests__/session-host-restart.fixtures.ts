import type { UserLookupResult } from '@shared/domain/stale-session-host'
import { vi } from 'vitest'
import type { SessionHostProcessRecord } from '../session-host-process-record'
import type { SessionHostRestartDependencies } from '../session-host-restart'
import type { InspectedSessionHost } from '../session-host-restart-types'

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
export function fakeWorld(
  initial: Partial<FakeHost> | null,
  options: {
    readonly ownLookup?: UserLookupResult
    readonly record?: 'own' | 'none' | 'reused'
    readonly lockHeld?: boolean
    readonly upgradePending?: boolean
    readonly anotherClientStartsFirst?: boolean
    readonly confirm?: boolean
    readonly restartService?: boolean
    /** The Host answers the stop with a refusal. */
    readonly refusesStop?: boolean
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
    requestStop: vi.fn<() => void>(),
    kill: vi.fn<(processId: number) => void>(),
    start: vi.fn<() => void>(),
    restartService: vi.fn<() => void>(),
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
      if (options.refusesStop) throw new Error('capability denied')
      const stopping = { hostInstanceId: host.instance, processId: host.processId }
      if (host.exitsOnStop) host = null
      return stopping
    },
    isUnanswered: (error) => error instanceof Error && error.message === 'timed out',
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
  /** Another client replaces the Host, which then runs `activeRuns`. */
  const replaceHost = (activeRuns: number) => {
    startHost('host-other-client', 7000)
    if (host) host.activeRuns = activeRuns
  }
  return { dependencies, calls, elapsed: () => clock, replaceHost }
}
