import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LocalSessionWatchInput, LocalSessionWatchResult } from '../local-session-event-client'
import { runRemoteSessionHostRendererPump } from '../session-host-renderer-recovery'

const paths = {
  stateRoot: '/state',
  legacyDatabasePath: '/state/legacy.sqlite',
  databasePath: '/state/host.sqlite',
  recoveryDatabasePath: '/state/recovery.sqlite',
  credentialPath: '/state/credential',
  endpoint: '/state/host.sock',
  endpointDirectory: '/state',
  endpointCapabilityPath: null,
}

/** The ten failed recoveries before the pump backs off to 30 s: 250 ms doubling to 4 s. */
const BACKOFF_BEFORE_LONG_WAIT_MS = 250 + 500 + 1_000 + 2_000 + 4_000 * 5
const LONG_WAIT_MS = 30_000

function timerWait(milliseconds: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted()
    const abort = () => {
      clearTimeout(timer)
      reject(signal?.reason)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort)
      resolve()
    }, milliseconds)
    signal?.addEventListener('abort', abort, { once: true })
  })
}

/**
 * A profile whose Host is gone and whose launches all fail, until `startHost` (another client,
 * such as `openwaggle run`) starts one. `frozen` leaves a Host that accepts connections and never
 * answers a subscription, as a stopped process does. `hostListensAfterWatch` starts the other
 * client's Host right after that many subscriptions failed, before this window's next launch.
 */
function hostScenario(
  options: { readonly frozen?: boolean; readonly hostListensAfterWatch?: number } = {},
) {
  const abortController = new AbortController()
  let listening = options.frozen === true
  let subscribedAt: number | undefined
  const watch = vi.fn(async (input: LocalSessionWatchInput) => {
    if (options.frozen) throw new Error('Timed out waiting for the Local Session Host.')
    if (!listening) {
      if (watch.mock.calls.length === options.hostListensAfterWatch) listening = true
      throw Object.assign(new Error('connect ENOENT /state/host.sock'), {
        code: 'ENOENT',
        syscall: 'connect',
      })
    }
    await input.onSnapshot?.([])
    subscribedAt = Date.now()
    return new Promise<LocalSessionWatchResult>(() => {})
  })
  const ensure = vi.fn(async () => {
    throw new Error('The Session Host exited before it listened.')
  })
  const hasNoListener = vi.fn(async (_endpoint: string) => !listening)
  const pump = runRemoteSessionHostRendererPump({
    paths,
    clientVersion: 'test',
    dependencies: {
      watch,
      ensure,
      refreshPaths: async (candidate) => candidate,
      wait: timerWait,
      logger: { warn: vi.fn(), error: vi.fn() },
      now: () => Date.now(),
      hasNoListener,
    },
    signal: abortController.signal,
    handlers: { onSnapshot: vi.fn(), onResyncRequired: vi.fn(), onEvent: vi.fn() },
  })
  return {
    watch,
    ensure,
    startHost: () => {
      listening = true
    },
    subscribedAt: () => subscribedAt,
    stop: async () => {
      abortController.abort()
      await pump
    },
  }
}

// QA of #663 (Q6): after many failed starts the window waited out its 30 s backoff, so its
// banner stayed up 50-80 s after the CLI had started a Host.
describe('a window waiting out its Host launch backoff', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 0 })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('reconnects within a probe interval of a Host listening, without launching one', async () => {
    const scenario = hostScenario()
    // Ten failed recoveries, then a few seconds into the 30 s wait.
    await vi.advanceTimersByTimeAsync(BACKOFF_BEFORE_LONG_WAIT_MS + 5_000)
    const launchesBeforeHost = scenario.ensure.mock.calls.length
    expect(launchesBeforeHost).toBe(10)
    expect(scenario.subscribedAt()).toBeUndefined()

    scenario.startHost()
    const hostStartedAt = Date.now()
    await vi.advanceTimersByTimeAsync(2_000)

    const subscribedAt = scenario.subscribedAt()
    expect(subscribedAt).toBeDefined()
    expect((subscribedAt ?? Infinity) - hostStartedAt).toBeLessThanOrEqual(2_000)
    expect(scenario.ensure).toHaveBeenCalledTimes(launchesBeforeHost)
    await scenario.stop()
  })

  // The other client's Host listened before this window's launch failed for it: nothing had
  // listened when the subscription failed, so the recovery waits no longer than a probe.
  it('reconnects soon after a Host that came up while its own launch failed', async () => {
    const scenario = hostScenario({ hostListensAfterWatch: 10 })
    await vi.advanceTimersByTimeAsync(BACKOFF_BEFORE_LONG_WAIT_MS)
    expect(scenario.watch).toHaveBeenCalledTimes(10)
    const hostListenedAt = Date.now()

    await vi.advanceTimersByTimeAsync(2_000)

    const subscribedAt = scenario.subscribedAt()
    expect(subscribedAt).toBeDefined()
    expect((subscribedAt ?? Infinity) - hostListenedAt).toBeLessThanOrEqual(2_000)
    expect(scenario.ensure).toHaveBeenCalledTimes(10)
    await scenario.stop()
  })

  it('keeps the 30 s backoff between launches while no Host listens', async () => {
    const scenario = hostScenario()
    await vi.advanceTimersByTimeAsync(BACKOFF_BEFORE_LONG_WAIT_MS + 1_000)
    expect(scenario.ensure).toHaveBeenCalledTimes(10)

    await vi.advanceTimersByTimeAsync(LONG_WAIT_MS - 2_000)
    expect(scenario.ensure).toHaveBeenCalledTimes(10)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(scenario.ensure).toHaveBeenCalledTimes(11)
    await scenario.stop()
  })

  it('keeps the backoff for a Host that listens all along but never subscribes', async () => {
    const scenario = hostScenario({ frozen: true })
    await vi.advanceTimersByTimeAsync(BACKOFF_BEFORE_LONG_WAIT_MS + 1_000)
    const watchesBeforeLongWait = scenario.watch.mock.calls.length

    await vi.advanceTimersByTimeAsync(LONG_WAIT_MS - 2_000)
    expect(scenario.watch).toHaveBeenCalledTimes(watchesBeforeLongWait)
    await scenario.stop()
  })
})
