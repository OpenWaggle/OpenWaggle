/**
 * The Parallel Waggle group service (ADR 0100, docs/specs/parallel-waggle.md): the Host owns a
 * group of peer root Sessions, answers the window's commands on it, rolls its status up and
 * publishes it, keeps what a restart interrupted, and starts the automatic Fusion.
 *
 * Every command and refresh of one group runs under that group's lock, so a command, a Session
 * event and the Host's sweep never interleave on it.
 */
import type { ParallelWaggleGroupId, SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import type { ParallelWaggleGroupRecord } from '../../ports/parallel-waggle-group-repository'
import type { ParallelWaggleGroupMaintenanceShape } from '../../ports/parallel-waggle-group-maintenance'
import type {
  ParallelWaggleCommandCaller,
  ParallelWaggleServiceShape,
} from '../../ports/parallel-waggle-service'
import { type ParallelWaggleContext, refusal } from './parallel-waggle-context'
import { askOtherModels } from './parallel-waggle-ask'
import { addAttempt, createGroup, replayCreate } from './parallel-waggle-create'
import { maybeFuseAutomatically } from './parallel-waggle-auto-fusion'
import { startFusion } from './parallel-waggle-fusion'
import { makeGroupLocks } from './parallel-waggle-group-locks'
import { archiveGroup, detachMember, keepMember, renameGroup } from './parallel-waggle-keep'
import { launchPlannedMembers } from './parallel-waggle-launch'
import { publishGroup } from './parallel-waggle-publish'
import { type HeldAttempts, restartReleasedAttempts, retryAttempt } from './parallel-waggle-restart'
import { readGroup } from './parallel-waggle-summary'
import { inspectGroup, readMemberReplies } from './parallel-waggle-inspection'

/** How many groups a sweep or a recovery refreshes at once. */
const REFRESH_CONCURRENCY = 2

/** Launches what a failed or interrupted fan-out left planned, group by group, under the lock. */
function launchUnlaunchedGroups(
  ctx: ParallelWaggleContext,
  withGroup: ReturnType<typeof makeGroupLocks>['withGroup'],
) {
  return Effect.gen(function* () {
    const unlaunched = yield* ctx.repository.listUnlaunchedMembers()
    const groupIds = [...new Set(unlaunched.map((member) => member.groupId))]
    for (const groupId of groupIds) {
      yield* withGroup(
        groupId,
        Effect.gen(function* () {
          const group = yield* ctx.repository.getGroup(groupId)
          if (group?.status === 'active') yield* launchPlannedMembers(ctx, group)
        }),
      )
    }
  })
}

/** The active group an earlier command with this key made, read as `read` reads a group. */
function activeGroupForKey<A>(
  ctx: ParallelWaggleContext,
  idempotencyKey: string,
  read: (group: ParallelWaggleGroupRecord) => Effect.Effect<A>,
) {
  return Effect.gen(function* () {
    const earlier = yield* ctx.repository.findGroupByKey(idempotencyKey)
    return earlier?.status === 'active' ? yield* read(earlier) : null
  })
}

/** Retries the Attempt a Session is: the group it belongs to is found first, then locked. */
function retryBySession(
  ctx: ParallelWaggleContext,
  lock: <A>(groupId: ParallelWaggleGroupId, effect: Effect.Effect<A>) => Effect.Effect<A>,
  command: Parameters<ParallelWaggleServiceShape['retryAttempt']>[0],
  heldAttempts: HeldAttempts,
  caller: ParallelWaggleCommandCaller | undefined,
) {
  return Effect.gen(function* () {
    const member = yield* ctx.repository.findMemberBySession(command.sessionId)
    if (member === null) return refusal('member-not-found', 'That Session is not in a group.')
    return yield* lock(
      member.groupId,
      Effect.gen(function* () {
        const group = yield* ctx.repository.getGroup(member.groupId)
        if (group === null) return refusal('group-not-found', 'The group no longer exists.')
        return yield* retryAttempt(ctx, group, command, heldAttempts, caller).pipe(Effect.orDie)
      }),
    )
  })
}

export function makeParallelWaggleGroupService(ctx: ParallelWaggleContext) {
  const { withGroup, withCreateKey } = makeGroupLocks()

  /** Groups every member of which is finished: the timer leaves them to Session events. */
  const settledGroups = new Set<ParallelWaggleGroupId>()

  /** Attempts seen held back by their Workspace setup, started again once it lets them. */
  const heldAttempts: HeldAttempts = new Set()

  const refresh = (groupId: ParallelWaggleGroupId) =>
    withGroup(
      groupId,
      Effect.gen(function* () {
        const reading = yield* publishGroup(ctx, groupId)
        if (reading?.kind !== 'active') {
          settledGroups.delete(groupId)
          return reading
        }
        const before = yield* ctx.repository.getGroup(groupId)
        const setupPending =
          before === null
            ? false
            : yield* restartReleasedAttempts(ctx, before, reading.unstarted, heldAttempts)
        // An Attempt the setup holds, or that just started again, is not finished: this reading is
        // out of date, and a Fusion made from it would skip it.
        if (!setupPending) yield* maybeFuseAutomatically(ctx, groupId, reading)
        const after = yield* publishGroup(ctx, groupId)
        const group = yield* ctx.repository.getGroup(groupId)
        const settled =
          !setupPending &&
          after?.kind === 'active' &&
          (after.summary.status === 'done' || after.summary.status === 'failed') &&
          !after.launching &&
          !(group?.autoFuse === true && group.autoFusionState === 'waiting')
        if (settled) settledGroups.add(groupId)
        else settledGroups.delete(groupId)
        return after
      }),
    )

  /** After a command: the lock is held by the caller, so read and fuse without taking it again. */
  const afterCommand = <A>(groupId: ParallelWaggleGroupId, outcome: A) =>
    publishGroup(ctx, groupId).pipe(Effect.as(outcome))

  const groupOf = (command: { readonly groupId: ParallelWaggleGroupId }) => command.groupId

  /** A read of one group that writes, publishes and starts nothing, so it never waits on a command. */
  const read = (group: ParallelWaggleGroupRecord) =>
    readGroup(ctx, group).pipe(
      Effect.map((reading) => (reading.kind === 'active' ? reading.summary : null)),
    )

  const launchUnlaunched = () => launchUnlaunchedGroups(ctx, withGroup)

  const service: ParallelWaggleServiceShape = {
    listGroups: () =>
      Effect.gen(function* () {
        const groups = yield* ctx.repository.listActiveGroups()
        const summaries = yield* Effect.forEach(groups, read, {
          concurrency: REFRESH_CONCURRENCY,
        })
        return summaries.flatMap((summary) => (summary === null ? [] : [summary]))
      }).pipe(Effect.orDie),
    listHeldSessions: () => ctx.repository.listHeldSessionIds(),
    getGroup: (groupId) =>
      Effect.gen(function* () {
        const group = yield* ctx.repository.getGroup(groupId)
        return group?.status === 'active' ? yield* read(group) : null
      }).pipe(Effect.orDie),
    groupForKey: (idempotencyKey) =>
      activeGroupForKey(ctx, idempotencyKey, read).pipe(Effect.orDie),
    inspectGroup: (groupId) => inspectGroup(ctx, groupId).pipe(Effect.orDie),
    readReplies: (group) => readMemberReplies(ctx, group).pipe(Effect.orDie),
    askOtherModels: (command, caller) =>
      withCreateKey(
        command.idempotencyKey,
        askOtherModels(ctx, command, withGroup, (groupId) => replayCreate(ctx, groupId), caller),
      ).pipe(Effect.orDie),
    createGroup: (command, caller) =>
      withCreateKey(command.idempotencyKey, createGroup(ctx, command, withGroup, caller)).pipe(
        Effect.orDie,
      ),
    addAttempt: (command) =>
      withGroup(groupOf(command), addAttempt(ctx, command)).pipe(Effect.orDie),
    startFusion: (command, caller) =>
      withGroup(groupOf(command), startFusion(ctx, command, caller)).pipe(Effect.orDie),
    keep: (command) => withGroup(groupOf(command), keepMember(ctx, command)).pipe(Effect.orDie),
    archiveGroup: (command) =>
      withGroup(groupOf(command), archiveGroup(ctx, command)).pipe(Effect.orDie),
    detachMember: (command) =>
      withGroup(groupOf(command), detachMember(ctx, command)).pipe(Effect.orDie),
    renameGroup: (command) =>
      withGroup(groupOf(command), renameGroup(ctx, command)).pipe(Effect.orDie),
    retryAttempt: (command, caller) =>
      retryBySession(ctx, withGroup, command, heldAttempts, caller).pipe(Effect.orDie),
  }

  const maintenance: ParallelWaggleGroupMaintenanceShape = {
    sessionChanged: (sessionId: SessionId) =>
      Effect.gen(function* () {
        const member = yield* ctx.repository.findMemberBySession(sessionId)
        if (member === null) return false
        yield* refresh(member.groupId)
        return true
      }).pipe(Effect.orDie),
    recover: () =>
      Effect.gen(function* () {
        // A claim that never planned a Fusion is released; one that did stays, even if that Fusion's
        // Session was deleted since, so a deleted Fusion is not made again.
        yield* ctx.repository.releaseUnrecordedAutoFusionClaims()
        yield* launchUnlaunched()
        const groups = yield* ctx.repository.listActiveGroups()
        for (const group of groups) yield* refresh(group.id)
      }).pipe(Effect.orDie),
    sweep: () =>
      Effect.gen(function* () {
        // A launch that failed for now is tried again here, not only at the next start.
        yield* launchUnlaunched()
        const groups = (yield* ctx.repository.listActiveGroups()).filter(
          (group) => !settledGroups.has(group.id),
        )
        yield* Effect.forEach(groups, (group) => refresh(group.id), {
          concurrency: REFRESH_CONCURRENCY,
        })
      }).pipe(Effect.orDie),
  }
  return { service, maintenance, afterCommand }
}
