import type { SessionHostEventEnvelope } from '@shared/types/session-host-event'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import { listPendingAgentLoopInteractions } from '../application/agent-loop-interaction-broker'
import { isDesktopAppConnected } from '../application/desktop-notifications/desktop-app-presence'
import { DesktopNotificationLedger } from '../application/desktop-notifications/desktop-notification-ledger'
import {
  DesktopNotificationObserver,
  observesDesktopNotificationEvent,
} from '../application/desktop-notifications/desktop-notification-observer'
import { installDesktopNotificationList } from '../application/desktop-notifications/desktop-notification-registry'
import { installScheduledTaskAttentionListener } from '../application/desktop-notifications/desktop-notification-signals'
import { HostStateDesktopNotifications } from '../application/desktop-notifications/host-state-desktop-notifications'
import { hivePendingRequestsBySession } from '../application/hive-pending-requests'
import { createLogger } from '../logger'
import { DesktopNotificationFacts } from '../ports/desktop-notification-facts'
import { DesktopNotificationHostPresenter } from '../ports/desktop-notification-host-presenter'
import { SettingsService, type SettingsServiceShape } from '../services/settings-service'
import { forkHostEventSubscriber } from './host-event-subscriber-loop'
import { publishSessionHostEvent, tryGetSessionHostEventRuntime } from './session-host-events'

const logger = createLogger('desktop-notifications')

/** Stuck Workers are derived; their check runs at most this often after a state change. */
const STUCK_SCAN_DEBOUNCE_MS = 1_000
/**
 * Runs lost with the previous Host are announced this long after start, so a desktop app that
 * started the Host has connected and shows them, instead of the Host.
 */
const HOST_LOSS_ANNOUNCE_DELAY_MS = 10_000

function changesStuckWorkers(envelope: SessionHostEventEnvelope) {
  const { payload } = envelope
  if (payload.kind === 'session-state-changed') return true
  return payload.kind === 'session-list-changed' && payload.catalogOnly !== true
}

/** "Resume runs when a usage limit resets" (#735), off when the settings cannot be read. */
function resumeSwitch(settings: SettingsServiceShape) {
  return () =>
    settings.get().pipe(
      Effect.map((current) => current.resumeAtUsageLimitReset),
      Effect.orElseSucceed(() => false),
    )
}

/**
 * The Session Host's Desktop notifications (ADR 0062): observes the Host's own events, decides
 * when a notification is due, and serves the outstanding ones to the desktop app.
 *
 * Marked pure: only the Host runs it, and the bundler keeps a top-level call it cannot tell is pure,
 * which held the whole feature (25 KB) in the commands' bundle.
 */
export const runDesktopNotificationsBackground = /* @__PURE__ */ Effect.gen(function* () {
  const eventRuntime = tryGetSessionHostEventRuntime()
  if (!eventRuntime) return
  const facts = yield* DesktopNotificationFacts
  const hostPresenter = yield* DesktopNotificationHostPresenter
  const settings = yield* SettingsService
  const services = yield* Effect.context()
  const runFork = Effect.runForkWith(services)
  const ledger = new DesktopNotificationLedger({
    facts,
    readSettings: () => settings.get(),
    publish: publishSessionHostEvent,
    desktopAppConnected: isDesktopAppConnected,
    hostPresenter,
  })
  const observer = new DesktopNotificationObserver({
    ledger,
    facts,
    pendingRequest: (sessionId) => hivePendingRequestsBySession().get(sessionId) ?? null,
    resumesAtUsageLimitReset: resumeSwitch(settings),
  })
  const hostState = new HostStateDesktopNotifications({
    ledger,
    observer,
    facts,
    now: () => Date.now(),
  })
  // Recovery has already run: it marks the Runs it found interrupted with its own time.
  const hostStartedAt = Math.floor(performance.timeOrigin)
  const releaseList = installDesktopNotificationList(ledger)
  const releaseAttention = installScheduledTaskAttentionListener((signal) => {
    runFork(hostState.notifyScheduledTaskAttention(signal))
  })
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      releaseAttention()
      releaseList()
    }),
  )

  let stuckScanDue = true
  yield* Effect.forkScoped(
    Effect.gen(function* () {
      while (true) {
        if (stuckScanDue) {
          stuckScanDue = false
          yield* hostState.scanStuckWorkers().pipe(
            Effect.catchCause((cause) => {
              if (Cause.hasInterruptsOnly(cause)) return Effect.failCause(cause)
              stuckScanDue = true
              return Effect.logWarning(
                'Stuck Workers could not be checked for Desktop notifications',
                cause,
              )
            }),
          )
        }
        // A held Ready to read whose expected Hive wake never started (ADR 0065).
        yield* Effect.gen(function* () {
          if (!observer.holdingReadyToRead) return
          // Only Worker Runs use the limit; the person's own Runs never hold a wake back.
          const active = yield* facts.activeWorkerRunCount()
          const { sessionHostRunCeiling } = yield* settings.get()
          yield* observer.settleHeldReadyToRead(Date.now(), active >= sessionHostRunCeiling)
        }).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning('Held Ready to read could not be re-checked', cause),
          ),
        )
        yield* Effect.sleep(STUCK_SCAN_DEBOUNCE_MS)
      }
    }),
  )
  yield* Effect.forkScoped(
    Effect.sleep(HOST_LOSS_ANNOUNCE_DELAY_MS).pipe(
      Effect.andThen(hostState.notifyRunsInterruptedByHostLoss(hostStartedAt)),
    ),
  )

  yield* forkHostEventSubscriber({
    eventHub: eventRuntime.eventHub,
    accepts: (event) => observesDesktopNotificationEvent(event.payload),
    hostStartedAt,
    onEvent: (event) => {
      if (changesStuckWorkers(event)) stuckScanDue = true
      return observer.handle(event)
    },
    onCanonicalResync: ({ since }) =>
      Effect.gen(function* () {
        const pendingInteractions = listPendingAgentLoopInteractions()
        stuckScanDue = false
        yield* hostState.scanStuckWorkers().pipe(
          Effect.onError(() =>
            Effect.sync(() => {
              stuckScanDue = true
            }),
          ),
        )
        return yield* observer.reconcile({
          pendingInteractions,
          settledSince: since,
          now: Date.now(),
        })
      }),
    onRecovered: (recovery) => {
      if (recovery.recoveredVia === 'cursor-replay') {
        logger.warn('Desktop notifications missed Host events', {
          reason: recovery.reason,
          consecutiveResyncs: recovery.consecutiveResyncs,
          recoveredVia: recovery.recoveredVia,
        })
        return
      }
      logger.warn('Desktop notifications missed Host events', {
        reason: recovery.reason,
        consecutiveResyncs: recovery.consecutiveResyncs,
        recoveredVia: recovery.recoveredVia,
        ...recovery.counts,
      })
    },
  })
})
