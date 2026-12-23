/**
 * The group's automatic Fusion (ADR 0100): it starts once every Attempt is finished, claims once in
 * SQLite so a reload never starts it twice, and fuses the Attempts that are done.
 */
import type { ParallelWaggleGroupId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { createLogger } from '../../logger'
import { automaticFusionDecision } from '../../domain/parallel-waggle/parallel-waggle-rollup'
import type { ParallelWaggleContext } from './parallel-waggle-context'
import { beginFusion } from './parallel-waggle-fusion'
import type { GroupReading } from './parallel-waggle-summary'

const logger = createLogger('parallel-waggle')

export function autoFusionKey(groupId: string) {
  return `auto:${groupId}`
}

/** Starts the automatic Fusion when the group asks for it and every Attempt is finished. */
export function maybeFuseAutomatically(
  ctx: ParallelWaggleContext,
  groupId: ParallelWaggleGroupId,
  reading: Extract<GroupReading, { kind: 'active' }>,
) {
  return Effect.gen(function* () {
    const group = yield* ctx.repository.getGroup(groupId)
    if (
      group === null ||
      !group.autoFuse ||
      group.fusionModel === null ||
      group.autoFusionState !== 'waiting' ||
      reading.launching
    ) {
      return reading
    }
    const decision = automaticFusionDecision(reading.attempts.map((attempt) => attempt.state))
    if (decision.action === 'wait') return reading
    if (decision.action === 'skip') {
      yield* ctx.repository.setAutoFusionState(group.id, 'skipped')
      return reading
    }
    // The claim is written before the Fusion is planned, so a reload never starts it twice.
    if (!(yield* ctx.repository.claimAutoFusion(group.id, ctx.now()))) return reading
    const sources = decision.attemptIndexes.flatMap((index) => {
      const attempt = reading.attempts[index]
      return attempt?.facts ? [{ record: attempt.record, facts: attempt.facts }] : []
    })
    const outcome = yield* beginFusion(ctx, {
      group,
      sources,
      model: group.fusionModel,
      thinkingLevel: group.fusionThinkingLevel,
      commandKey: autoFusionKey(group.id),
      automatic: true,
    }).pipe(
      // If beginFusion fails or dies before inserting the Fusion member, release only this group's claim.
      Effect.onError(() =>
        ctx.repository.releaseUnrecordedAutoFusionClaims(group.id).pipe(Effect.ignore),
      ),
    )
    if (outcome.status === 'refused') {
      logger.warn('The automatic Fusion could not start', { groupId: group.id, code: outcome.code })
      yield* ctx.repository.setAutoFusionState(group.id, 'skipped')
    }
    return reading
  })
}
