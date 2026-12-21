import * as SqlClient from 'effect/sql/SqlClient'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import {
  type HiveParentWakeOutcome,
  type HiveWakeAuthority,
  wakeIdleParent,
  wakeSessionForPendingReports,
} from '../application/hive-parent-wake'
import {
  installHiveParentWakeHandler,
  installManualReportWakeHandler,
} from '../application/hive-parent-wake-request'
import { createLogger } from '../logger'
import { resolveHiveWakeAuthority } from './hive-parent-wake-authority'
import { createHiveParentWakeScheduler } from './hive-parent-wake-scheduler'
import { tryGetSessionHostEventRuntime } from './session-host-events'

const logger = createLogger('hive-parent-wake')

const HIVE_WAKE_HOST_SHUTTING_DOWN = 'the Session Host is shutting down'

function isDraining() {
  return tryGetSessionHostEventRuntime()?.liveness.isDraining() === true
}

type HiveParentWakeDependencies =
  | Effect.Services<ReturnType<typeof wakeIdleParent<never>>>
  | Effect.Services<ReturnType<typeof wakeSessionForPendingReports>>
  | SqlClient.SqlClient

/**
 * Installs the Session Host's Hive wake handler (`hive-parent-wake.ts`). Each wake runs in the
 * background, so Run settlement and Delegation commands never wait on it, and one parent's wakes
 * run one at a time (`hive-parent-wake-scheduler.ts`).
 */
export const installHiveParentWake = Effect.gen(function* () {
  const context = yield* Effect.context<HiveParentWakeDependencies>()
  const scheduler = createHiveParentWakeScheduler({
    start: (request, done) => {
      const { parentSessionId } = request
      // A draining Host starts no Run; a drain that begins later is caught just before the start.
      if (isDraining()) {
        logger.info('A Hive wake was refused: the Session Host is shutting down', {
          parentSessionId,
        })
        done(undefined)
        return
      }
      let outcome: HiveParentWakeOutcome | undefined
      let authorityRefused = false
      Effect.runFork(
        wakeIdleParent(request, (candidate) =>
          SqlClient.SqlClient.pipe(
            Effect.flatMap((sql) =>
              isDraining()
                ? Effect.succeed<HiveWakeAuthority>({ blocked: HIVE_WAKE_HOST_SHUTTING_DOWN })
                : resolveHiveWakeAuthority(sql, candidate),
            ),
            Effect.tap((authority) =>
              Effect.sync(() => {
                if (authority.blocked === undefined) return
                authorityRefused = true
                logger.info('A Hive wake was refused', {
                  parentSessionId,
                  reason: authority.blocked,
                })
              }),
            ),
          ),
        ).pipe(
          Effect.tap((result) =>
            Effect.sync(() => {
              outcome = result
              // A start the parent's own Session Control refused (it got a Run meanwhile).
              if (result === 'refused' && !authorityRefused) {
                logger.info('A Hive wake start was refused', { parentSessionId })
              }
            }),
          ),
          Effect.provide(context),
          Effect.catchCause((cause) =>
            Effect.sync(() => {
              if (Cause.hasInterruptsOnly(cause)) return
              logger.warn('A Hive wake failed', { parentSessionId, cause: Cause.pretty(cause) })
            }),
          ),
          Effect.ensuring(Effect.sync(() => done(outcome))),
        ),
      )
    },
    onDeferredFull: (parentSessionId) =>
      logger.warn('A Hive wake was dropped: too many parents wait for a free Run', {
        parentSessionId,
      }),
  })
  const release = installHiveParentWakeHandler(scheduler.request)
  const releaseManual = installManualReportWakeHandler((sessionId) =>
    isDraining()
      ? Effect.succeed({
          status: 'refused' as const,
          code: 'host_draining',
          reason: HIVE_WAKE_HOST_SHUTTING_DOWN,
        })
      : wakeSessionForPendingReports(sessionId).pipe(Effect.provide(context)),
  )
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      release()
      releaseManual()
    }),
  )
})
