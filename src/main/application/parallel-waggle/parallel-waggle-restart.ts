/**
 * Starts an Attempt again whose first Run failed before its prompt was sent (ADR 0100). A new
 * worktree's Workspace setup that awaits the person's check stops the first Run that way, the same
 * as in the composer, whose Retry resends the prompt the window still holds. The Host launched
 * these Sessions and holds the prompt, so the Host resends it: when the person asks (Retry on the
 * Attempt), and by itself once the setup no longer holds an Attempt, so that one answer to the
 * setup starts every Attempt.
 */
import type { ParallelWaggleMemberId } from '@shared/types/brand'
import type { RetryParallelWaggleAttemptCommand } from '@shared/types/parallel-waggle'
import * as Effect from 'effect/Effect'
import { createLogger } from '../../logger'
import type {
  ParallelWaggleGroupRecord,
  ParallelWaggleMemberRecord,
} from '../../ports/parallel-waggle-group-repository'
import {
  isUnstarted,
  type ParallelWaggleSessionFacts,
} from '../../domain/parallel-waggle/parallel-waggle-session-facts'
import {
  applied,
  groupHold,
  narrowedGroup,
  type ParallelWaggleContext,
  refusal,
  saveGroupHold,
} from './parallel-waggle-context'
import type { ParallelWaggleCommandCaller } from '../../ports/parallel-waggle-service'
import { publishGroup } from './parallel-waggle-publish'
import type { ReadMember } from './parallel-waggle-summary'

const logger = createLogger('parallel-waggle')

/** Attempts the Host saw held by their setup, so it starts them once the setup lets them. */
export type HeldAttempts = Set<ParallelWaggleMemberId>

/**
 * Sends the Attempt's prompt again. It names no model: the Session still has the one it was
 * launched with, and naming it would run the Host's model check on a start that never had one.
 */
function restartMember(
  ctx: ParallelWaggleContext,
  group: ParallelWaggleGroupRecord,
  member: ParallelWaggleMemberRecord,
  facts: ParallelWaggleSessionFacts,
) {
  return ctx.sessions.restart({
    sessionId: facts.sessionId,
    prompt: member.launchPrompt ?? group.promptText,
    attachmentIds: member.launchAttachmentIds,
    ...groupHold(group),
  })
}

/** Retry on an Attempt's card: the prompt goes to its Session again. */
export function retryAttempt(
  ctx: ParallelWaggleContext,
  group: ParallelWaggleGroupRecord,
  command: RetryParallelWaggleAttemptCommand,
  held: HeldAttempts,
  caller?: ParallelWaggleCommandCaller,
) {
  return Effect.gen(function* () {
    if (group.status !== 'active') {
      return refusal('group-not-active', 'The group is no longer active.')
    }
    const member = (yield* ctx.repository.listMembers(group.id)).find(
      (candidate) => candidate.sessionId === command.sessionId && candidate.membership === 'active',
    )
    if (member === undefined) return refusal('member-not-found', 'That member is not in the group.')
    const facts = yield* ctx.sessions.facts(command.sessionId)
    if (!isUnstarted(facts) || facts === null) {
      return refusal(
        'member-not-retryable',
        'Only an Attempt whose run failed before its prompt was sent can start again.',
      )
    }
    // The send runs under the caller's ceiling (the group's authority stays, since a caller of
    // Retry holds `sessions:message` only), and the group keeps that ceiling once it is accepted.
    const heldGroup = narrowedGroup(group, caller, 'message')
    const outcome = yield* restartMember(ctx, heldGroup, member, facts)
    if (outcome.status === 'refused') return refusal('member-not-retryable', outcome.message)
    yield* saveGroupHold(ctx, group, heldGroup)
    held.delete(member.id)
    // A retried Attempt gives a skipped automatic Fusion another chance once it finishes.
    if (group.autoFusionState === 'skipped') {
      yield* ctx.repository.setAutoFusionState(group.id, 'waiting')
    }
    let reading = yield* publishGroup(ctx, group.id)
    // Retrying one Attempt after answering Workspace setup can also unblock its sibling Attempts.
    if (reading?.kind === 'active' && reading.unstarted.length > 0) {
      const restarted = yield* restartReleasedAttempts(ctx, heldGroup, reading.unstarted, held)
      if (restarted) reading = yield* publishGroup(ctx, group.id)
    }
    return applied(reading?.kind === 'active' ? reading.summary : null, [])
  })
}

/**
 * Starts the Attempts whose Workspace setup released them (either directly reviewed, adopted from
 * a sibling's answer, or previously seen held and now clear). An Attempt that failed for another
 * reason reports `'clear'` without being in `held`, so it is never started on its own. Answers
 * whether an Attempt is still held or was just started, so the reading is out of date and the
 * group stays in the Host's sweep.
 */
export function restartReleasedAttempts(
  ctx: ParallelWaggleContext,
  group: ParallelWaggleGroupRecord,
  unstarted: readonly ReadMember[],
  held: HeldAttempts,
) {
  return Effect.gen(function* () {
    let pending = false
    for (const entry of unstarted) {
      const { facts, record } = entry
      if (facts === null || record.sessionId === null) continue
      const state = yield* ctx.sessions.setupState(record.sessionId).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            logger.warn('Could not read the Workspace setup of a Parallel Waggle member', {
              memberId: record.id,
              error: error.message,
            })
            return held.has(record.id) ? ('held' as const) : ('clear' as const)
          }),
        ),
      )
      if (state === 'held') {
        held.add(record.id)
        pending = true
        continue
      }
      if (state === 'clear' && !held.has(record.id)) continue
      const outcome = yield* restartMember(ctx, group, record, facts).pipe(
        Effect.catch((error) =>
          Effect.succeed({ status: 'refused', message: error.message } as const),
        ),
      )
      if (outcome.status === 'started') {
        held.delete(record.id)
        if (group.autoFusionState === 'skipped') {
          yield* ctx.repository.setAutoFusionState(group.id, 'waiting')
        }
        pending = true
      } else {
        logger.warn('A Parallel Waggle Attempt could not be started again', {
          memberId: record.id,
          message: outcome.message,
        })
      }
    }
    return pending
  })
}
