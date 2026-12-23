/**
 * What `read` and `wait` (v1.1) see of a group: whether it settled, and each member's latest reply,
 * longer than the card's excerpt and cut at `PARALLEL_WAGGLE_READ_REPLY_MAX_LENGTH` with a flag.
 */
import { PARALLEL_WAGGLE_READ_REPLY_MAX_LENGTH } from '@shared/constants/parallel-waggle'
import type { ParallelWaggleGroupId } from '@shared/types/brand'
import type { ParallelWaggleGroupSummary } from '@shared/types/parallel-waggle'
import type { ParallelWaggleMemberReply } from '@shared/types/parallel-waggle-operations'
import * as Effect from 'effect/Effect'
import type { ParallelWaggleInspection } from '../../ports/parallel-waggle-service'
import type { ParallelWaggleContext } from './parallel-waggle-context'
import { readGroup } from './parallel-waggle-summary'

/** How many members' replies are read from the Host at once. */
const REPLY_READ_CONCURRENCY = 4

export function readMemberReplies(ctx: ParallelWaggleContext, group: ParallelWaggleGroupSummary) {
  return Effect.forEach(
    group.members,
    (member) =>
      ctx.sessions
        .lastReply({
          sessionId: member.sessionId,
          // One more than the limit tells a reply that fits from one that was cut.
          maxChars: PARALLEL_WAGGLE_READ_REPLY_MAX_LENGTH + 1,
        })
        .pipe(
          Effect.catch(() => Effect.succeed(null)),
          Effect.map((reply) => {
            const truncated = reply !== null && reply.length > PARALLEL_WAGGLE_READ_REPLY_MAX_LENGTH
            return {
              sessionId: member.sessionId,
              reply: truncated
                ? `${reply.slice(0, PARALLEL_WAGGLE_READ_REPLY_MAX_LENGTH - 1).trimEnd()}…`
                : reply,
              truncated,
            } satisfies ParallelWaggleMemberReply
          }),
        ),
    { concurrency: REPLY_READ_CONCURRENCY },
  )
}

/** The group's summary and whether it settled; null when it is not an active group. */
export function inspectGroup(ctx: ParallelWaggleContext, groupId: ParallelWaggleGroupId) {
  return Effect.gen(function* () {
    const group = yield* ctx.repository.getGroup(groupId)
    if (group?.status !== 'active') return null
    const reading = yield* readGroup(ctx, group)
    if (reading.kind !== 'active') return null
    const idle = reading.summary.members.every(
      (member) => member.state !== 'preparing' && member.state !== 'running',
    )
    const fusionDue = group.autoFuse && group.autoFusionState === 'waiting'
    return {
      group: reading.summary,
      settled: idle && !reading.launching && !fusionDue,
    } satisfies ParallelWaggleInspection
  })
}
