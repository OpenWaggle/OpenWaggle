import type { SessionId } from '@shared/types/brand'
import type { InlineVisualizationReference } from '@shared/types/inline-visualization'
import type { VisualizationCheckStatusValue } from '@shared/types/visualization-check'
import { extractInlineVisualizationReferences } from '@shared/utils/inline-visualization'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import { sha256 } from '../adapters/platform/hashing'
import {
  type FailedVisualizationCheck,
  nextVisualizationCheckRound,
  visualizationCheckFollowUp,
  visualizationCheckStatusEvent,
} from '../domain/session-control/visualization-check-follow-up'
import { createLogger } from '../logger'
import {
  InlineVisualizationCheck,
  type InlineVisualizationCheckShape,
} from '../ports/inline-visualization-check'
import { SettingsService } from '../services/settings-service'
import { publishSessionHostEvent } from '../session-host/session-host-events'
import { readInlineVisualizationSourceOperation } from './inline-visualization-source-read'
import { executeSessionControlMutation } from './session-control-command-service'
import { publishControlResponse } from './session-control-event-projection'
import type { VisualizationCheckRequest } from './visualization-check-request'

/*
 * The Host's own Visualization check of a reply (ADR 0111). After a Run settles, each
 * visualization its final reply references whose current content the agent did not already check
 * is checked on the Host. A failure queues one automatic fix Follow-up in the same Session, at
 * most twice for one reply; anything else does nothing more. It runs after settlement, never in
 * the Run's or the queue's way, and what it finds reaches the transcript as a live status only.
 */

const logger = createLogger('visualization-check')

/** The most distinct sources one reply gets checked, so a reply full of references stays bounded. */
const MAX_CHECKED_SOURCES_PER_REPLY = 8

/** Why no fix Follow-up was queued: the caller may not message the Session now, or the Host drains. */
export type VisualizationCheckAuthority = (
  request: Pick<
    VisualizationCheckRequest,
    'sessionId' | 'runId' | 'callerId' | 'runAuthorizationOverride'
  >,
) => Effect.Effect<string | undefined, unknown>

function publishStatus(sessionId: SessionId, status: VisualizationCheckStatusValue) {
  publishSessionHostEvent({
    kind: 'session-transport',
    sessionId,
    event: visualizationCheckStatusEvent(status, Date.now()),
  })
}

function distinctReferences(finalResponse: string) {
  const byPath = new Map<string, InlineVisualizationReference>()
  for (const reference of extractInlineVisualizationReferences(finalResponse)) {
    if (!byPath.has(reference.path)) byPath.set(reference.path, reference)
  }
  return [...byPath.values()].slice(0, MAX_CHECKED_SOURCES_PER_REPLY)
}

/** The references whose current bytes no check of this Session covered, with their source hash. */
function referencesToCheck(
  request: VisualizationCheckRequest,
  check: InlineVisualizationCheckShape,
  references: readonly InlineVisualizationReference[],
) {
  return Effect.gen(function* () {
    const unchecked: InlineVisualizationReference[] = []
    for (const reference of references) {
      const read = yield* readInlineVisualizationSourceOperation(request.sessionId, reference.path)
      if (read.status !== 'loaded') {
        if (read.reason !== 'session-missing') unchecked.push(reference)
        continue
      }
      const checked = yield* check.wasChecked({
        sessionId: request.sessionId,
        sourcePath: reference.path,
        sourceSha256: sha256(read.contents, 'hex'),
      })
      if (!checked) unchecked.push(reference)
    }
    return unchecked
  })
}

function queueFix(
  request: VisualizationCheckRequest,
  failures: readonly FailedVisualizationCheck[],
  authority: VisualizationCheckAuthority,
) {
  return Effect.gen(function* () {
    const round = nextVisualizationCheckRound(request.fixRun)
    if (round === undefined) return false
    const blocked = yield* authority(request)
    if (blocked !== undefined) {
      logger.info('A Visualization check fix was not queued', {
        sessionId: request.sessionId,
        reason: blocked,
      })
      return false
    }
    const settings = yield* SettingsService
    const snapshot = yield* settings.get()
    const followUp = visualizationCheckFollowUp({
      sessionId: request.sessionId,
      runId: request.runId,
      round,
      failures,
    })
    const response = yield* executeSessionControlMutation({
      callerId: request.callerId,
      hostRunCeiling: snapshot.sessionHostRunCeiling,
      visualizationCheck: followUp.marker,
      request: followUp.request,
    })
    publishControlResponse(response)
    const { outcome } = response
    if (outcome.effect === 'rejected') {
      logger.info('A Visualization check fix was refused', {
        sessionId: request.sessionId,
        code: outcome.code,
      })
      return false
    }
    return true
  })
}

type SetStatus = (sourcePath: string, state: VisualizationCheckStatusValue['state']) => void

/** Runs each check in turn: a source that failed is returned, any other leaves "Checking…". */
function runChecks(
  request: VisualizationCheckRequest,
  check: InlineVisualizationCheckShape,
  unchecked: readonly InlineVisualizationReference[],
  setStatus: SetStatus,
) {
  return Effect.gen(function* () {
    const failures: FailedVisualizationCheck[] = []
    for (const reference of unchecked) {
      const result = yield* check.check({
        sessionId: request.sessionId,
        sourcePath: reference.path,
        ...(reference.title === undefined ? {} : { title: reference.title }),
        ...(reference.mode === undefined ? {} : { mode: reference.mode }),
      })
      if (result.status !== 'failed') {
        setStatus(reference.path, 'idle')
        continue
      }
      failures.push({
        source: {
          sourcePath: reference.path,
          ...(reference.title === undefined ? {} : { title: reference.title }),
        },
        result,
      })
    }
    return failures
  })
}

/**
 * Checks what `request`'s reply references and queues the fix Follow-up a failure calls for.
 * Publishes each source's status as it goes: `checking` while its check runs, `fixing` once its
 * fix is queued (it ends when the fix Run settles, which asks for this again with `fixRun`), and
 * `idle` otherwise. Never fails: a Host that cannot read or check a source leaves it as it is.
 */
export function checkVisualizationsAfterRun(
  request: VisualizationCheckRequest,
  authority: VisualizationCheckAuthority,
) {
  const shown = new Map<string, VisualizationCheckStatusValue['state']>()
  const setStatus: SetStatus = (sourcePath, state) => {
    if ((shown.get(sourcePath) ?? 'idle') === state) return
    shown.set(sourcePath, state)
    publishStatus(request.sessionId, { sourcePath, state })
  }
  // The sources a fix Run was asked to fix still say "Fixing…" until this settles them.
  const fixed = request.fixRun?.sources ?? []
  const requeued = new Set<string>()
  for (const source of fixed) shown.set(source.sourcePath, 'fixing')

  return Effect.gen(function* () {
    const check = yield* Effect.serviceOption(InlineVisualizationCheck)
    const unchecked = Option.isNone(check)
      ? []
      : yield* referencesToCheck(
          request,
          check.value,
          distinctReferences(request.finalResponse ?? ''),
        )
    for (const reference of unchecked) setStatus(reference.path, 'checking')
    for (const source of fixed) {
      if (!unchecked.some((reference) => reference.path === source.sourcePath)) {
        setStatus(source.sourcePath, 'idle')
      }
    }
    if (Option.isNone(check)) return
    const failures = yield* runChecks(request, check.value, unchecked, setStatus)
    if (failures.length === 0) return
    const queued = yield* queueFix(request, failures, authority)
    for (const failure of failures) {
      if (queued) requeued.add(failure.source.sourcePath)
      setStatus(failure.source.sourcePath, queued ? 'fixing' : 'idle')
    }
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        if (Cause.hasInterruptsOnly(cause)) return
        logger.warn('A Visualization check failed', {
          sessionId: request.sessionId,
          cause: Cause.pretty(cause),
        })
      }),
    ),
    // A check that ended early leaves no source stuck on "Checking…" or prior "Fixing…".
    Effect.ensuring(
      Effect.sync(() => {
        for (const [sourcePath, state] of shown) {
          if (state === 'checking') setStatus(sourcePath, 'idle')
        }
        for (const source of fixed) {
          if (!requeued.has(source.sourcePath)) setStatus(source.sourcePath, 'idle')
        }
      }),
    ),
  )
}
