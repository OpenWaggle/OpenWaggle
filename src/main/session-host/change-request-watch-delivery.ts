import * as SqlClient from 'effect/sql/SqlClient'
import type { SessionId } from '@shared/types/brand'
import {
  SESSION_CONTROL_CONTRACT_VERSION,
  type SessionControlMutationResponse,
} from '@shared/types/session-control'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import { messageCallerBlockReason } from '../adapters/session-follow-up-authorization'
import { hasAnyActiveRun } from '../application/active-session-runs'
import { executeSessionControlMutation } from '../application/session-control-command-service'
import { publishControlResponse } from '../application/session-control-event-projection'
import { createLogger } from '../logger'
import {
  ChangeRequestWatchRepository,
  type ChangeRequestWatchSessionActivity,
} from '../ports/change-request-watch-repository'
import { PiSessionFiles } from '../ports/pi-session-discovery'
import { SettingsService } from '../services/settings-service'
import type {
  ChangeRequestWatchDelivery,
  ChangeRequestWatchWake,
} from './change-request-watch-poller'
import { runInitiatorCeiling } from './session-agent-run-ceiling'
import { tryGetSessionHostEventRuntime } from './session-host-events'

/*
 * How a Change request watch's message starts a Run (glossary: Change request watch). It starts
 * one only in an idle Session, as a Heartbeat does (ADR 0057): no active Run, no queued Follow-up,
 * and the pi CLI did not write last. Like a Hive wake (ADR 0030), the Run acts for the caller of
 * the Session's latest Run, whose authority is checked again as Follow-up delivery checks it, and
 * it keeps only a narrowing Run mode: ask-for-approval when that Run or whoever started it was.
 * A Session that never ran acts for the desktop user, who alone can start a watch on it.
 */

const logger = createLogger('change-request-watch')

const DESKTOP_APP_CALLER_ID = 'gui:local-user'

const BUSY_REFUSALS: ReadonlySet<string> = new Set([
  'run_already_active',
  'session_run_active',
  'session_not_idle',
  'host_run_ceiling_reached',
  'parent_concurrency_limit_reached',
])

function isDraining() {
  return tryGetSessionHostEventRuntime()?.liveness.isDraining() === true
}

function piCliWroteLast(piSessionFile: string | null) {
  return Effect.gen(function* () {
    if (!piSessionFile) return false
    const files = yield* Effect.serviceOption(PiSessionFiles)
    if (Option.isNone(files)) return false
    return (yield* files.value.lastPromptOrigin(piSessionFile)) === 'outside'
  })
}

/**
 * Whether a Session can take a wake now: it exists and is not archived (`refused`), and nothing
 * runs or waits in it and the pi CLI did not write last (`busy` otherwise).
 */
export function watchWakeHold(
  activity: ChangeRequestWatchSessionActivity | null,
  live: { readonly runActive: boolean; readonly piCliWroteLast: boolean },
) {
  if (activity === null || activity.archived) return 'refused'
  if (activity.activeRunId !== null || live.runActive || activity.followUpCount > 0) return 'busy'
  return live.piCliWroteLast ? 'busy' : null
}

/** How the Host answered the wake's start: a busy refusal is tried again on a later tick. */
export function deliveryOf(response: SessionControlMutationResponse) {
  const { outcome } = response
  if (outcome.effect === 'started-run') return 'started' satisfies ChangeRequestWatchDelivery
  if (outcome.effect === 'rejected' && BUSY_REFUSALS.has(outcome.code)) {
    return 'busy' satisfies ChangeRequestWatchDelivery
  }
  return 'refused' satisfies ChangeRequestWatchDelivery
}

/** Starts the wake's Run when its Session is idle; `busy` keeps the changes for a later try. */
export function deliverChangeRequestWatchWake(wake: ChangeRequestWatchWake) {
  return Effect.gen(function* () {
    if (isDraining()) return 'busy' satisfies ChangeRequestWatchDelivery
    const sessionId: SessionId = wake.sessionId
    const repository = yield* ChangeRequestWatchRepository
    const activity = yield* repository.sessionActivity(sessionId)
    const early = watchWakeHold(activity, {
      runActive: hasAnyActiveRun(sessionId),
      piCliWroteLast: false,
    })
    if (early !== null || activity === null) return early ?? 'refused'
    const held = watchWakeHold(activity, {
      runActive: false,
      piCliWroteLast: yield* piCliWroteLast(activity.piSessionFile),
    })
    if (held !== null) return held
    const sql = yield* SqlClient.SqlClient
    const latest = activity.latestRun
    const callerId = latest?.callerId ?? DESKTOP_APP_CALLER_ID
    const blocked = yield* messageCallerBlockReason(sql, sessionId, callerId)
    if (blocked) {
      logger.info('A change request watch wake was refused', { sessionId, reason: blocked })
      return 'refused' satisfies ChangeRequestWatchDelivery
    }
    const ceiling = latest === null ? null : yield* runInitiatorCeiling(sql, sessionId, latest.id)
    const asks =
      ceiling === 'ask-for-approval' || latest?.runAuthorizationOverride === 'ask-for-approval'
    const settings = yield* SettingsService
    const snapshot = yield* settings.get()
    yield* repository.recordWakeCaller({ idempotencyKey: wake.idempotencyKey, callerId })
    const response = yield* executeSessionControlMutation({
      callerId,
      hostRunCeiling: snapshot.sessionHostRunCeiling,
      request: {
        contractVersion: SESSION_CONTROL_CONTRACT_VERSION,
        requestId: wake.idempotencyKey,
        idempotencyKey: wake.idempotencyKey,
        command: {
          operation: 'start',
          sessionId,
          ...(asks ? { runAuthorizationOverride: 'ask-for-approval' as const } : {}),
          input: { text: wake.text, attachmentIds: [] },
        },
      },
    })
    publishControlResponse(response)
    return deliveryOf(response)
  })
}
