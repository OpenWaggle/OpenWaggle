/**
 * What the Parallel Waggle group service's parts share (ADR 0100): the ports the layer resolved,
 * the caches of what a member costs or changed, and the outcomes a command answers. The parts are
 * plain functions of this context, so no part needs the Effect environment.
 */
import type {
  ParallelWaggleDiffStats,
  ParallelWaggleGroupSummary,
  ParallelWaggleOutcome,
  ParallelWaggleRefusalCode,
  ParallelWaggleRefusedOutcome,
} from '@shared/types/parallel-waggle'
import type { AgentAuthorizationMode } from '@shared/types/agent-authorization'
import type { ParallelWaggleGroupId, ParallelWaggleMemberId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import type { ParallelWaggleAdmissionShape } from '../../ports/parallel-waggle-admission'
import type { ParallelWaggleGroupEventsShape } from '../../ports/parallel-waggle-group-events'
import type {
  ParallelWaggleGroupRecord,
  ParallelWaggleGroupRepositoryShape,
} from '../../ports/parallel-waggle-group-repository'
import type { ParallelWaggleSessionsShape } from '../../ports/parallel-waggle-sessions'
import type { ParallelWaggleSettingsRepositoryShape } from '../../ports/parallel-waggle-settings-repository'
import type { ParallelWaggleWorkspacesShape } from '../../ports/parallel-waggle-workspaces'

/** A cached read of something costly about a member, valid while its `key` is the same. */
export interface MemberReadCache<T> {
  readonly key: string
  readonly value: T
}

/** What a member read found, and whether it is worth keeping: a failed read is repeated, not cached. */
export interface MemberRead<T> {
  readonly value: T
  readonly keep: boolean
}

/** Answers from the cache while `key` is the same, otherwise reads and keeps a read worth keeping. */
export function cachedMemberRead<T>(
  store: Map<ParallelWaggleMemberId, MemberReadCache<T>>,
  memberId: ParallelWaggleMemberId,
  key: string,
  read: Effect.Effect<MemberRead<T>>,
) {
  return Effect.gen(function* () {
    const hit = store.get(memberId)
    if (hit?.key === key) return hit.value
    const found = yield* read
    if (found.keep) store.set(memberId, { key, value: found.value })
    return found.value
  })
}

export interface ParallelWaggleContext {
  readonly repository: ParallelWaggleGroupRepositoryShape
  readonly sessions: ParallelWaggleSessionsShape
  readonly workspaces: ParallelWaggleWorkspacesShape
  readonly admission: ParallelWaggleAdmissionShape
  readonly events: ParallelWaggleGroupEventsShape
  readonly settings: ParallelWaggleSettingsRepositoryShape
  readonly now: () => number
  readonly newId: () => string
  /** Diff stats, reply excerpts and costs by member, so a refresh does not re-read what is settled. */
  readonly caches: {
    readonly diffs: Map<ParallelWaggleMemberId, MemberReadCache<ParallelWaggleDiffStats | null>>
    readonly replies: Map<ParallelWaggleMemberId, MemberReadCache<string | null>>
    readonly costs: Map<ParallelWaggleMemberId, MemberReadCache<number | null>>
    /** The summary each group last published, as JSON, so an unchanged group is not published again. */
    readonly published: Map<ParallelWaggleGroupId, string>
    /** The members each group's last reading kept, so the cached reads of one that left can go. */
    readonly members: Map<ParallelWaggleGroupId, ReadonlySet<ParallelWaggleMemberId>>
  }
}

export function makeParallelWaggleCaches() {
  const caches: ParallelWaggleContext['caches'] = {
    diffs: new Map(),
    replies: new Map(),
    costs: new Map(),
    published: new Map(),
    members: new Map(),
  }
  return caches
}

function forgetMembers(
  caches: ParallelWaggleContext['caches'],
  memberIds: Iterable<ParallelWaggleMemberId>,
) {
  for (const id of memberIds) {
    caches.diffs.delete(id)
    caches.replies.delete(id)
    caches.costs.delete(id)
  }
}

/** Keeps the cached reads of the members a group still has; the others left it (archived, detached, deleted). */
export function pruneMemberCaches(
  ctx: ParallelWaggleContext,
  groupId: ParallelWaggleGroupId,
  liveMemberIds: readonly ParallelWaggleMemberId[],
) {
  const live = new Set(liveMemberIds)
  forgetMembers(
    ctx.caches,
    [...(ctx.caches.members.get(groupId) ?? [])].filter((id) => !live.has(id)),
  )
  ctx.caches.members.set(groupId, live)
}

/** Drops everything cached for an ended group, its members' reads included. */
export function forgetGroupCaches(
  ctx: ParallelWaggleContext,
  groupId: ParallelWaggleGroupId,
  memberIds: readonly ParallelWaggleMemberId[],
) {
  forgetMembers(ctx.caches, [...(ctx.caches.members.get(groupId) ?? []), ...memberIds])
  ctx.caches.members.delete(groupId)
  ctx.caches.published.delete(groupId)
}

/** The narrower of two ceilings; null is no ceiling at all, the person's. */
export function narrowerCeiling(
  left: AgentAuthorizationMode | null | undefined,
  right: AgentAuthorizationMode | null | undefined,
) {
  return left === 'ask-for-approval' || right === 'ask-for-approval'
    ? ('ask-for-approval' as const)
    : (left ?? right ?? null)
}

/**
 * The group held to the caller's ceiling as well (ADR 0105). A caller whose ceiling is narrower
 * than the group's narrows the group for good, so a launch the sweep repeats or an automatic
 * Fusion is never wider than what the narrowest caller who touched the group was allowed.
 */
export function holdGroupTo(
  ctx: ParallelWaggleContext,
  group: ParallelWaggleGroupRecord,
  ceiling: AgentAuthorizationMode | undefined,
) {
  return Effect.gen(function* () {
    const held = narrowerCeiling(group.authorizationCeiling, ceiling)
    if (held === null || held === group.authorizationCeiling) return group
    yield* ctx.repository.setGroupCeiling(group.id, held)
    return { ...group, authorizationCeiling: held } satisfies ParallelWaggleGroupRecord
  })
}

export function refusal(code: ParallelWaggleRefusalCode, message: string) {
  return { status: 'refused', code, message } as const satisfies ParallelWaggleRefusedOutcome
}

export function applied(
  group: ParallelWaggleGroupSummary | null,
  createdMemberIds: readonly ParallelWaggleMemberId[],
) {
  return { status: 'applied', group, createdMemberIds } as const satisfies ParallelWaggleOutcome
}
