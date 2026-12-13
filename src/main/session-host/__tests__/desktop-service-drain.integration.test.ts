import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it } from 'vitest'
import {
  browserCommand,
  browserResult,
} from '../../application/__tests__/desktop-service-broker.test-harness'
import { startDesktopApp, startDesktopHost, waitUntil } from './desktop-service-drain.test-harness'

/** A lease that lapses in well under a second without a poll or heartbeat, as 15 s would. */
const SHORT_LEASE = { leaseTimeoutMs: 600, pollTimeoutMs: 100 }
/** Past the lease timeout: today the Host has dropped the app's lease by then. */
const PAST_THE_LEASE_MS = SHORT_LEASE.leaseTimeoutMs * 3
/** How soon a Host whose last Run ended stops; a held poll would take its whole wait. */
const PROMPT_STOP_MS = 1_000
const TEST_TIMEOUT_MS = 30_000

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function host(options: Parameters<typeof startDesktopHost>[0] = {}) {
  const started = await startDesktopHost(options)
  cleanups.push(() => started.close())
  return started
}

async function desktopApp(paths: Parameters<typeof startDesktopApp>[0]) {
  const app = await startDesktopApp(paths)
  cleanups.push(() => app.close())
  return app
}

const delay = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds))

/** A browser tool call of the Run, as the Host's browser automation sends it. */
const runBrowserCall = (broker: Awaited<ReturnType<typeof host>>['broker']) =>
  Effect.runPromise(broker.execute(browserCommand))

// A Run the drain waits for keeps its desktop tools until it ends (ADR 0079): the desktop app
// connected to the Host keeps polling, beating and answering commands, and none of that holds
// the Host once the Run ended.
describe('a draining Session Host and the desktop app serving its Run', () => {
  it(
    'serves the Run past the lease timeout, then stops as soon as the Run ends',
    async () => {
      const desktop = await host({ timing: SHORT_LEASE })
      const app = await desktopApp(desktop.paths)
      const releaseRun = desktop.liveness.acquire('run')
      const drainStart = app.log.length
      desktop.liveness.requestDrain('stop')

      await delay(PAST_THE_LEASE_MS)

      await expect(
        app.request({ operation: 'heartbeat', leaseId: app.lease.id }),
      ).resolves.toMatchObject({ accepted: true })
      await expect(runBrowserCall(desktop.broker)).resolves.toEqual(browserResult)
      expect(app.executed).toHaveLength(1)
      const refusedPolls = app
        .since(drainStart, 'poll')
        .filter((entry) => entry.outcome !== 'answered' && entry.outcome !== 'pending')
      expect(refusedPolls).toEqual([])
      expect(desktop.stop.requestedAt).toBeNull()

      const runEndedAt = Date.now()
      releaseRun()
      await waitUntil(() => desktop.stop.requestedAt !== null, PROMPT_STOP_MS, 'the Host to stop')
      expect((desktop.stop.requestedAt ?? 0) - runEndedAt).toBeLessThan(PROMPT_STOP_MS)
      // Until it exits, a Host that decided to stop refuses the app's next connection.
      await expect(app.request({ operation: 'heartbeat', leaseId: app.lease.id })).rejects.toThrow(
        'The Session Host is stopping',
      )
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'stops when the Run ends while the app waits in a poll, without waiting for the poll',
    async () => {
      // The app's poll waits three seconds for commands, as it waits five in the app.
      const desktop = await host({ timing: { leaseTimeoutMs: 15_000, pollTimeoutMs: 3_000 } })
      const app = await desktopApp(desktop.paths)
      const releaseRun = desktop.liveness.acquire('run')
      const drainStart = app.log.length
      desktop.liveness.requestDrain('stop')
      // A poll the draining Host answered, and the next one, now waiting.
      const drainPolls = () => app.since(drainStart, 'poll')
      await waitUntil(
        () =>
          drainPolls().at(-2)?.outcome === 'answered' && drainPolls().at(-1)?.outcome === 'pending',
        10_000,
        'a poll answered during the drain, and the next one waiting',
      )
      const waiting = drainPolls().at(-1)

      releaseRun()

      await waitUntil(() => desktop.stop.requestedAt !== null, PROMPT_STOP_MS, 'the Host to stop')
      expect(waiting?.outcome).toBe('pending')
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'gives an app that registers during the drain a working desktop for the Run',
    async () => {
      const desktop = await host({ timing: SHORT_LEASE })
      const releaseRun = desktop.liveness.acquire('run')
      desktop.liveness.requestDrain('stop')

      // The person reopens the app to watch the Run.
      const app = await desktopApp(desktop.paths)
      await delay(PAST_THE_LEASE_MS)

      await expect(runBrowserCall(desktop.broker)).resolves.toEqual(browserResult)
      expect(app.bridge.attachment()).toBe('attached')
      releaseRun()
      await waitUntil(() => desktop.stop.requestedAt !== null, PROMPT_STOP_MS, 'the Host to stop')
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'serves the Run until the deadline of an update stop, then stops as it did',
    async () => {
      const DEADLINE_MS = 2_000
      const run: { release: () => void } = { release: () => undefined }
      const desktop = await host({
        timing: SHORT_LEASE,
        // At the deadline the Host interrupts the Run, which ends.
        liveness: { interruptRunsAtDrainDeadline: () => run.release(), drainDeadlineSettleMs: 500 },
      })
      const app = await desktopApp(desktop.paths)
      run.release = desktop.liveness.acquire('run')
      const drainStartedAt = Date.now()
      desktop.liveness.requestDrain('upgrade', { deadlineMs: DEADLINE_MS })

      await delay(PAST_THE_LEASE_MS)
      await expect(runBrowserCall(desktop.broker)).resolves.toEqual(browserResult)
      expect(desktop.stop.requestedAt).toBeNull()
      const served = app.log.length

      await waitUntil(
        () => desktop.stop.requestedAt !== null,
        DEADLINE_MS + PROMPT_STOP_MS,
        'the Host to stop at the deadline',
      )
      const stoppedAfter = (desktop.stop.requestedAt ?? 0) - drainStartedAt
      expect(stoppedAfter).toBeGreaterThanOrEqual(DEADLINE_MS - 50)
      expect(stoppedAfter).toBeLessThan(DEADLINE_MS + PROMPT_STOP_MS)
      // The app was still polling at the deadline; its poll did not hold the Host past it.
      expect(app.since(served, 'poll').length).toBeGreaterThan(0)
    },
    TEST_TIMEOUT_MS,
  )
})
