/**
 * Reads a group's members from their Sessions and builds the summary the Host publishes (ADR 0100):
 * each member's state, diff stats, duration, cost and reply excerpt, and the group's rolled-up
 * status. It also notices that a member's Session is archived, and that the group fell under two
 * members, which are the two ways a group ends outside a command.
 */
import {
  MIN_ATTEMPTS_PER_GROUP,
  PARALLEL_WAGGLE_PROMPT_EXCERPT_MAX_LENGTH,
  PARALLEL_WAGGLE_REPLY_EXCERPT_MAX_LENGTH,
} from '@shared/constants/parallel-waggle'
import type {
  ParallelWaggleDiffStats,
  ParallelWaggleGroupRemovalReason,
  ParallelWaggleGroupSummary,
  ParallelWaggleMember,
  ParallelWaggleMemberState,
} from '@shared/types/parallel-waggle'
import * as Effect from 'effect/Effect'
import { createLogger } from '../../logger'
import {
  isFinishedState,
  memberStateFromFacts,
  promptExcerpt,
  rollUpGroupStatus,
} from '../../domain/parallel-waggle/parallel-waggle-rollup'
import type {
  ParallelWaggleGroupRecord,
  ParallelWaggleMemberRecord,
} from '../../ports/parallel-waggle-group-repository'
import {
  isUnstarted,
  type ParallelWaggleSessionFacts,
} from '../../domain/parallel-waggle/parallel-waggle-session-facts'
import { cachedMemberRead, type ParallelWaggleContext } from './parallel-waggle-context'

const logger = createLogger('parallel-waggle')

/** A running member's diff is read at most this often; a settled one is read once. */
const RUNNING_DIFF_REFRESH_MS = 5000
const RUNNING_COST_REFRESH_MS = 15_000
/** How many members a group reads from the Host at once. */
const MEMBER_READ_CONCURRENCY = 4

/** One active member with what its Session said just now. */
export interface ReadMember {
  readonly record: ParallelWaggleMemberRecord
  readonly facts: ParallelWaggleSessionFacts | null
  readonly state: ParallelWaggleMemberState
}

/** What a reading found that the Host saves: reading alone writes nothing. */
export interface ReadingSettlement {
  /** Members whose Sessions were archived outside the group. */
  readonly archivedOutside: readonly ParallelWaggleMemberRecord['id'][]
  /** Members whose state differs from the one saved. */
  readonly stateChanges: readonly {
    readonly id: ParallelWaggleMemberRecord['id']
    readonly state: ParallelWaggleMemberState
  }[]
}

export type GroupReading =
  | {
      readonly kind: 'active'
      readonly summary: ParallelWaggleGroupSummary
      /** Launched Attempts in index order, with their state, for the automatic Fusion. */
      readonly attempts: readonly ReadMember[]
      /** Members whose first Run failed before their prompt was sent, Fusions included. */
      readonly unstarted: readonly ReadMember[]
      /** A member is planned and its Session is not launched yet. */
      readonly launching: boolean
      readonly settle: ReadingSettlement
    }
  | {
      readonly kind: 'ended'
      readonly reason: ParallelWaggleGroupRemovalReason
      readonly settle: ReadingSettlement
    }

/** A read the Host could not make now leaves the field empty and is not kept: it is read again. */
function attempted<A>(effect: Effect.Effect<A, Error>, fallback: A, what: string) {
  return effect.pipe(
    Effect.map((value) => ({ value, keep: true })),
    Effect.catch((error) =>
      Effect.sync(() => {
        logger.warn(`Could not read ${what} of a Parallel Waggle member`, { error: error.message })
        return { value: fallback, keep: false }
      }),
    ),
  )
}

function lenient<A>(effect: Effect.Effect<A, Error>, fallback: A, what: string) {
  return attempted(effect, fallback, what).pipe(Effect.map((read) => read.value))
}

function bucket(now: number, windowMs: number) {
  return Math.floor(now / windowMs)
}

function memberDiff(
  ctx: ParallelWaggleContext,
  group: ParallelWaggleGroupRecord,
  read: ReadMember,
) {
  const { record, facts, state } = read
  const worktreePath = facts?.worktreePath ?? null
  // No diff yet while the worktree is still being made: its folder is planned before Git checks
  // it out, and a half-checked-out tree measures as every file deleted.
  if (
    record.workspace !== 'worktree' ||
    group.baseCommit === null ||
    worktreePath === null ||
    facts?.worktreeReady !== true
  ) {
    return Effect.succeed<ParallelWaggleDiffStats | null>(null)
  }
  const baseCommit = group.baseCommit
  const key = isFinishedState(state)
    ? `settled:${String(facts?.updatedAt)}`
    : `live:${String(bucket(ctx.now(), RUNNING_DIFF_REFRESH_MS))}`
  // The Host's Git answers null when it could not measure (a throw, a missing base): not kept.
  const measure = ctx.workspaces
    .diffStats({ workingPath: worktreePath, baseCommit })
    .pipe(Effect.map((diff) => ({ value: diff, keep: diff !== null })))
  return cachedMemberRead(ctx.caches.diffs, record.id, key, measure)
}

function memberReply(ctx: ParallelWaggleContext, read: ReadMember) {
  const { record, facts } = read
  if (facts === null || facts.run === 'none') return Effect.succeed<string | null>(null)
  const { sessionId } = facts
  return cachedMemberRead(
    ctx.caches.replies,
    record.id,
    `${String(facts.updatedAt)}:${read.state}`,
    attempted(
      ctx.sessions.lastReply({ sessionId, maxChars: PARALLEL_WAGGLE_REPLY_EXCERPT_MAX_LENGTH }),
      null,
      'the reply',
    ),
  )
}

function memberCost(
  ctx: ParallelWaggleContext,
  group: ParallelWaggleGroupRecord,
  read: ReadMember,
) {
  const { record, facts, state } = read
  const piSessionId = facts?.piSessionId ?? null
  if (facts === null || piSessionId === null || facts.run === 'none') {
    return Effect.succeed<number | null>(null)
  }
  const key = isFinishedState(state)
    ? `settled:${String(facts.updatedAt)}`
    : `live:${String(bucket(ctx.now(), RUNNING_COST_REFRESH_MS))}`
  return cachedMemberRead(
    ctx.caches.costs,
    record.id,
    key,
    attempted(ctx.sessions.costUsd({ piSessionId, sinceMs: group.createdAt }), null, 'the cost'),
  )
}

function buildMember(
  ctx: ParallelWaggleContext,
  group: ParallelWaggleGroupRecord,
  read: ReadMember,
) {
  return Effect.gen(function* () {
    const { record, facts, state } = read
    const sessionId = record.sessionId
    if (sessionId === null) return yield* Effect.die(new Error('A planned member has no summary.'))
    const [diff, replyExcerpt, costUsd] = yield* Effect.all(
      [memberDiff(ctx, group, read), memberReply(ctx, read), memberCost(ctx, group, read)],
      { concurrency: 'unbounded' },
    )
    const shared = {
      id: record.id,
      groupId: record.groupId,
      sessionId,
      title: facts?.title.slice(0, PARALLEL_WAGGLE_PROMPT_EXCERPT_MAX_LENGTH) ?? '',
      model: record.model,
      thinkingLevel: record.thinkingLevel,
      index: record.index,
      state,
      workspace: record.workspace,
      diff,
      startedAt: facts?.startedAt ?? null,
      durationMs: isFinishedState(state) ? (facts?.durationMs ?? null) : null,
      costUsd,
      replyExcerpt,
    }
    const member: ParallelWaggleMember =
      record.fusion === null
        ? {
            ...shared,
            role: 'attempt',
            ...(record.variantLabel ? { variantLabel: record.variantLabel } : {}),
          }
        : { ...shared, role: 'fusion', fusion: record.fusion }
    return member
  })
}

/** Reads the facts of every member that has a Session; archived Sessions leave the group. */
function readMembers(ctx: ParallelWaggleContext, records: readonly ParallelWaggleMemberRecord[]) {
  return Effect.forEach(
    records,
    (record) =>
      Effect.gen(function* () {
        if (record.sessionId === null) return { record, facts: null, state: 'preparing' } as const
        const facts = yield* lenient(ctx.sessions.facts(record.sessionId), null, 'the Session')
        return { record, facts, state: memberStateFromFacts(facts) } as const
      }),
    { concurrency: MEMBER_READ_CONCURRENCY },
  )
}

function endReason(all: readonly ParallelWaggleMemberRecord[], activeCount: number) {
  if (activeCount > 0) return 'dissolved'
  return all.some((member) => member.membership === 'archived') ? 'archived' : 'deleted'
}

/** Saves what a reading found: the members archived outside the group, and the states that moved. */
export function settleReading(ctx: ParallelWaggleContext, settle: ReadingSettlement) {
  return Effect.gen(function* () {
    yield* ctx.repository.setMembership(settle.archivedOutside, 'archived')
    for (const change of settle.stateChanges) {
      yield* ctx.repository.setMemberState(change.id, change.state)
    }
  })
}

/**
 * The group as the Host publishes it, or why it ended. A group with fewer than two active members
 * (planned ones count) is no longer a group. A read only reads: what it found to save (members
 * archived outside the group, states that moved) is in `settle`, for the caller that may write.
 */
export function readGroup(ctx: ParallelWaggleContext, group: ParallelWaggleGroupRecord) {
  return Effect.gen(function* () {
    const records = yield* ctx.repository.listMembers(group.id)
    const active = records.filter((member) => member.membership === 'active')
    const read = yield* readMembers(ctx, active)
    const remaining = read.filter((entry) => entry.facts?.archived !== true)
    const settle: ReadingSettlement = {
      archivedOutside: read
        .filter((entry) => entry.facts?.archived === true)
        .map((entry) => entry.record.id),
      stateChanges: remaining
        .filter((entry) => entry.record.state !== entry.state)
        .map((entry) => ({ id: entry.record.id, state: entry.state })),
    }
    if (remaining.length < MIN_ATTEMPTS_PER_GROUP) {
      const reason = endReason(records, remaining.length)
      return { kind: 'ended', reason, settle } as const
    }
    const launched = remaining.filter((entry) => entry.record.sessionId !== null)
    // Fusions first, newest first, then Attempts by index.
    const ordered = [
      ...launched
        .filter((entry) => entry.record.role === 'fusion')
        .toSorted(
          (a, b) => b.record.createdAt - a.record.createdAt || b.record.index - a.record.index,
        ),
      ...launched.filter((entry) => entry.record.role === 'attempt'),
    ]
    const members = yield* Effect.forEach(ordered, (entry) => buildMember(ctx, group, entry), {
      concurrency: MEMBER_READ_CONCURRENCY,
    })
    const updatedAt = Math.max(
      group.updatedAt,
      ...launched.map((entry) => entry.facts?.updatedAt ?? 0),
    )
    const summaryVariants =
      group.variants && group.variants.length > 1
        ? { variants: group.variants.map(({ label, promptText }) => ({ label, promptText })) }
        : {}
    const summary: ParallelWaggleGroupSummary = {
      id: group.id,
      title: group.title.slice(0, PARALLEL_WAGGLE_PROMPT_EXCERPT_MAX_LENGTH),
      promptExcerpt: promptExcerpt(group.promptText),
      promptText: group.promptText,
      ...summaryVariants,
      projectPath: group.projectPath,
      baseRef: group.baseRef,
      baseCommit: group.baseCommit,
      workspace: group.workspace,
      autoFuse: group.autoFuse,
      fusionModel: group.fusionModel,
      fusionThinkingLevel: group.fusionThinkingLevel,
      status: rollUpGroupStatus(remaining.map((entry) => entry.state)),
      createdAt: group.createdAt,
      updatedAt,
      members,
    }
    return {
      kind: 'active',
      summary,
      attempts: remaining
        .filter((entry) => entry.record.role === 'attempt' && entry.record.sessionId !== null)
        .toSorted((a, b) => a.record.index - b.record.index),
      unstarted: remaining.filter(
        (entry) => entry.record.sessionId !== null && isUnstarted(entry.facts),
      ),
      launching: remaining.some((entry) => entry.record.sessionId === null),
      settle,
    } as const satisfies GroupReading
  })
}
