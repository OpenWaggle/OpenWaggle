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
import { intersectAuthorityScopes } from '../local-session-authority-limits'
import type { ParallelWaggleAdmissionShape } from '../../ports/parallel-waggle-admission'
import type { ParallelWaggleGroupEventsShape } from '../../ports/parallel-waggle-group-events'
import type {
  ParallelWaggleGroupAuthority,
  ParallelWaggleGroupRecord,
  ParallelWaggleGroupRepositoryShape,
} from '../../ports/parallel-waggle-group-repository'
import type { ParallelWaggleCommandCaller } from '../../ports/parallel-waggle-service'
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

/** What two callers' authorities both allow; null is no authority at all, the person's. */
export function narrowerAuthority(
  left: ParallelWaggleGroupAuthority | null,
  right: ParallelWaggleGroupAuthority | null | undefined,
) {
  if (right === null || right === undefined) return left
  if (left === null) return right
  const allowed = new Set(right.capabilities)
  const narrowed: ParallelWaggleGroupAuthority = {
    capabilities: left.capabilities.filter((capability) => allowed.has(capability)),
    scope: intersectAuthorityScopes(left.scope, right.scope),
    ...(left.workingDirectory === undefined ? {} : { workingDirectory: left.workingDirectory }),
  }
  return narrowed
}

/**
 * The group held to the caller's ceiling, capabilities and scope as well (ADR 0106). A caller
 * narrower than the group narrows it for good, so a launch the sweep repeats or an automatic
 * Fusion is never wider than what the narrowest caller who changed the group was allowed. The
 * caller of a command calls this once the command is accepted: a refused one changes nothing.
 */
export function holdGroupTo(
  ctx: ParallelWaggleContext,
  group: ParallelWaggleGroupRecord,
  caller: ParallelWaggleCommandCaller | undefined,
) {
  return Effect.gen(function* () {
    const authorizationCeiling = narrowerCeiling(
      group.authorizationCeiling,
      caller?.authorizationCeiling,
    )
    const authority = narrowerAuthority(group.authority, caller?.authority)
    if (
      authorizationCeiling === group.authorizationCeiling &&
      JSON.stringify(authority) === JSON.stringify(group.authority)
    ) {
      return group
    }
    yield* ctx.repository.setGroupHold(group.id, { authorizationCeiling, authority })
    return { ...group, authorizationCeiling, authority } satisfies ParallelWaggleGroupRecord
  })
}

/** What a new group is held to from the start: what its caller was held to, null for the person. */
export function callerHold(caller: ParallelWaggleCommandCaller | undefined) {
  return {
    authorizationCeiling: caller?.authorizationCeiling ?? null,
    authority: caller?.authority ?? null,
  }
}

/** What a call for the group is held to, as the Host's Sessions take it. */
export function groupHold(group: ParallelWaggleGroupRecord) {
  return { authorizationCeiling: group.authorizationCeiling, authority: group.authority }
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
