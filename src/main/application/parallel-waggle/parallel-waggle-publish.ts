/**
 * Reads a group, publishes `parallel-waggle-group-changed` when its summary changed, and ends a
 * group that fell under two members (ADR 0100). Every command and every Session event that may
 * change a group ends here, with the group's lock held.
 */
import type { ParallelWaggleGroupId } from '@shared/types/brand'
import type { ParallelWaggleGroupRemovalReason } from '@shared/types/parallel-waggle'
import * as Effect from 'effect/Effect'
import { createLogger } from '../../logger'
import type { ParallelWaggleGroupRecord } from '../../ports/parallel-waggle-group-repository'
import {
  forgetGroupCaches,
  type ParallelWaggleContext,
  pruneMemberCaches,
} from './parallel-waggle-context'
import { readGroup, settleReading } from './parallel-waggle-summary'

const logger = createLogger('parallel-waggle')

/** Deletes the group's retained copy of the prompt's attachments; its Attempts hold their own. */
export function discardRetainedAttachments(
  ctx: ParallelWaggleContext,
  group: ParallelWaggleGroupRecord,
) {
  const attachmentIds = [
    ...new Set([
      ...group.promptAttachmentIds,
      ...(group.variants ?? []).flatMap((variant) => variant.attachmentIds),
    ]),
  ]
  if (attachmentIds.length === 0) return Effect.void
  return ctx.sessions.discardAttachments({ attachmentIds, owner: 'retained' }).pipe(
    Effect.andThen(ctx.repository.setPromptAttachmentIds(group.id, [])),
    Effect.catch((error) =>
      Effect.sync(() =>
        logger.warn('Could not delete a Parallel Waggle prompt attachment copy', {
          groupId: group.id,
          error: error.message,
        }),
      ),
    ),
  )
}

/** Ends a group: it is no longer listed, its prompt copies go, and the windows are told. */
export function endGroup(
  ctx: ParallelWaggleContext,
  group: ParallelWaggleGroupRecord,
  reason: ParallelWaggleGroupRemovalReason,
) {
  return Effect.gen(function* () {
    yield* ctx.repository.setGroupStatus(group.id, reason === 'archived' ? 'archived' : 'dissolved')
    yield* discardRetainedAttachments(ctx, group)
    const members = yield* ctx.repository.listMembers(group.id)
    forgetGroupCaches(
      ctx,
      group.id,
      members.map((member) => member.id),
    )
    yield* ctx.events.publish({ type: 'removed', groupId: group.id, reason })
  })
}

/**
 * Reads the group now and tells the windows when it differs from what they were last told. The
 * reading is returned for the caller to act on (the automatic Fusion reads the Attempts' states).
 * `endedAs` forces the removal reason for a command that ended the group itself.
 */
export function publishGroup(
  ctx: ParallelWaggleContext,
  groupId: ParallelWaggleGroupId,
  endedAs?: ParallelWaggleGroupRemovalReason,
) {
  return Effect.gen(function* () {
    const group = yield* ctx.repository.getGroup(groupId)
    if (group?.status !== 'active') return null
    const reading = yield* readGroup(ctx, group)
    yield* settleReading(ctx, reading.settle)
    if (reading.kind === 'ended' || endedAs !== undefined) {
      const reason = endedAs ?? (reading.kind === 'ended' ? reading.reason : 'dissolved')
      yield* endGroup(ctx, group, reason)
      return { kind: 'ended', reason } as const
    }
    // A member that left the group (archived, detached, deleted) takes its cached reads with it.
    pruneMemberCaches(
      ctx,
      group.id,
      reading.summary.members.map((member) => member.id),
    )
    const json = JSON.stringify(reading.summary)
    if (ctx.caches.published.get(group.id) !== json) {
      ctx.caches.published.set(group.id, json)
      yield* ctx.events.publish({ type: 'upserted', group: reading.summary })
    }
    return reading
  })
}
