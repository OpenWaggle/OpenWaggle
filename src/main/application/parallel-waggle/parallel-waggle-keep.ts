/**
 * The `keep`, `archive-group` and `detach-member` commands (ADR 0100). Keep follows ADR 0060:
 * archiving never removes a worktree by itself, so a worktree with no changes is removed at once
 * (it holds nothing to lose), one with changes stays on disk, and only when the person ticks
 * "Also remove other worktrees" is it snapshotted to a hidden ref and then removed.
 */
import type {
  ArchiveParallelWaggleGroupCommand,
  DetachParallelWaggleMemberCommand,
  KeepParallelWaggleMemberCommand,
  RenameParallelWaggleGroupCommand,
} from '@shared/types/parallel-waggle'
import * as Effect from 'effect/Effect'
import { createLogger } from '../../logger'
import type {
  ParallelWaggleGroupRecord,
  ParallelWaggleMemberRecord,
} from '../../ports/parallel-waggle-group-repository'
import { applied, refusal, type ParallelWaggleContext } from './parallel-waggle-context'
import { publishGroup } from './parallel-waggle-publish'

const logger = createLogger('parallel-waggle')

interface WorktreeTally {
  removed: number
  kept: number
  /** One sentence per kept worktree. */
  keptReasons: string[]
}

const REASON_HAS_CHANGES = 'It has changes and was not asked to be removed.'
const REASON_UNMEASURED = 'It could not be checked for changes.'
const REASON_NO_SNAPSHOT = 'Its changes could not be saved before removal.'
const REASON_UNSETTLED = 'It could not be removed.'

function keepWorktree(tally: WorktreeTally, reason: string) {
  tally.kept += 1
  tally.keptReasons.push(reason)
}

function warn(message: string) {
  return (error: Error) => Effect.sync(() => logger.warn(message, { error: error.message }))
}

/** Stops a member's Run, if it has one, so its Session can be archived. Best effort. */
export function stopMember(ctx: ParallelWaggleContext, member: ParallelWaggleMemberRecord) {
  return Effect.gen(function* () {
    if (member.sessionId === null) return
    const facts = yield* ctx.sessions.facts(member.sessionId)
    if (facts?.activeRunId) {
      yield* ctx.sessions.interrupt({ sessionId: member.sessionId, runId: facts.activeRunId })
    }
  }).pipe(Effect.catch(warn('Could not stop a Parallel Waggle member before archiving it')))
}

/**
 * Settles one archived member's worktree. Without changes it is removed; with changes it is kept,
 * or, when `removeChanged`, saved under its hidden ref first and then removed.
 */
function settleWorktree(
  ctx: ParallelWaggleContext,
  group: ParallelWaggleGroupRecord,
  member: ParallelWaggleMemberRecord,
  removeChanged: boolean,
  tally: WorktreeTally,
) {
  return Effect.gen(function* () {
    if (
      member.sessionId === null ||
      member.workspace !== 'worktree' ||
      group.projectPath === null
    ) {
      return
    }
    const facts = yield* ctx.sessions.facts(member.sessionId)
    const worktreePath = facts?.worktreePath ?? null
    if (worktreePath === null || group.baseCommit === null) return
    const diff = yield* ctx.workspaces.diffStats({
      workingPath: worktreePath,
      baseCommit: group.baseCommit,
    })
    // A worktree that cannot be measured is kept: it may hold work.
    const hasChanges = diff === null || diff.files > 0
    if (hasChanges && !removeChanged) {
      keepWorktree(tally, diff === null ? REASON_UNMEASURED : REASON_HAS_CHANGES)
      return
    }
    if (hasChanges) {
      const snapshot = yield* ctx.workspaces.snapshot({
        workingPath: worktreePath,
        sessionId: member.sessionId,
        baseCommit: group.baseCommit,
      })
      if (snapshot === null) {
        keepWorktree(tally, REASON_NO_SNAPSHOT)
        return
      }
    }
    const removal = yield* ctx.workspaces.removeWorktree({
      projectPath: group.projectPath,
      worktreePath,
      force: hasChanges,
    })
    if (removal.removed) {
      tally.removed += 1
      return
    }
    logger.info('A Parallel Waggle worktree was kept', {
      memberId: member.id,
      reason: removal.reason,
    })
    keepWorktree(tally, removal.reason)
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        keepWorktree(tally, REASON_UNSETTLED)
        logger.warn('Could not settle a Parallel Waggle worktree', { cause: String(cause) })
      }),
    ),
  )
}

/** Archives members one by one; those archived are marked, and the failures are returned. */
function archiveMembers(
  ctx: ParallelWaggleContext,
  members: readonly ParallelWaggleMemberRecord[],
) {
  return Effect.gen(function* () {
    const archived: ParallelWaggleMemberRecord[] = []
    for (const member of members) {
      if (member.sessionId !== null) {
        yield* stopMember(ctx, member)
        const result = yield* Effect.result(ctx.sessions.archive(member.sessionId))
        if (result._tag === 'Failure') {
          logger.warn('Could not archive a Parallel Waggle member', {
            memberId: member.id,
            error: result.failure.message,
          })
          continue
        }
      }
      archived.push(member)
    }
    yield* ctx.repository.setMembership(
      archived.map((member) => member.id),
      'archived',
    )
    return archived
  })
}

export function keepMember(ctx: ParallelWaggleContext, command: KeepParallelWaggleMemberCommand) {
  return Effect.gen(function* () {
    const group = yield* ctx.repository.getGroup(command.groupId)
    if (group === null) return refusal('group-not-found', 'The group no longer exists.')
    if (group.status !== 'active') {
      return refusal('group-not-active', 'The group is no longer active.')
    }
    const members = (yield* ctx.repository.listMembers(group.id)).filter(
      (member) => member.membership === 'active',
    )
    const kept = members.find((member) => member.id === command.memberId)
    if (kept?.sessionId == null) {
      return refusal('member-not-found', 'That member is not in the group.')
    }
    const others = members.filter((member) => member.id !== kept.id)
    const archived = yield* archiveMembers(ctx, others)
    const tally: WorktreeTally = { removed: 0, kept: 0, keptReasons: [] }
    for (const member of archived) {
      yield* settleWorktree(ctx, group, member, command.removeOtherWorktrees, tally)
    }
    // The kept member is an ordinary Session now, so the group ends with it, whatever failed.
    yield* publishGroup(ctx, group.id, 'dissolved')
    return {
      status: 'applied',
      keptSessionId: kept.sessionId,
      worktrees: { removed: tally.removed, kept: tally.kept, keptReasons: tally.keptReasons },
    } as const
  })
}

export function archiveGroup(
  ctx: ParallelWaggleContext,
  command: ArchiveParallelWaggleGroupCommand,
) {
  return Effect.gen(function* () {
    const group = yield* ctx.repository.getGroup(command.groupId)
    if (group === null) return refusal('group-not-found', 'The group no longer exists.')
    if (group.status !== 'active') {
      return refusal('group-not-active', 'The group is no longer active.')
    }
    const members = (yield* ctx.repository.listMembers(group.id)).filter(
      (member) => member.membership === 'active',
    )
    const archived = yield* archiveMembers(ctx, members)
    // Archiving leaves every worktree on disk (ADR 0060). A member that would not archive keeps
    // the group open for another try.
    if (archived.length < members.length) {
      const reading = yield* publishGroup(ctx, group.id)
      return applied(reading?.kind === 'active' ? reading.summary : null, [])
    }
    yield* publishGroup(ctx, group.id, 'archived')
    return applied(null, [])
  })
}

export function detachMember(
  ctx: ParallelWaggleContext,
  command: DetachParallelWaggleMemberCommand,
) {
  return Effect.gen(function* () {
    const group = yield* ctx.repository.getGroup(command.groupId)
    if (group === null) return refusal('group-not-found', 'The group no longer exists.')
    if (group.status !== 'active') {
      return refusal('group-not-active', 'The group is no longer active.')
    }
    const member = (yield* ctx.repository.listMembers(group.id)).find(
      (candidate) => candidate.id === command.memberId && candidate.membership === 'active',
    )
    if (member === undefined) return refusal('member-not-found', 'That member is not in the group.')
    yield* ctx.repository.setMembership([member.id], 'detached')
    const reading = yield* publishGroup(ctx, group.id)
    return applied(reading?.kind === 'active' ? reading.summary : null, [])
  })
}

export function renameGroup(ctx: ParallelWaggleContext, command: RenameParallelWaggleGroupCommand) {
  return Effect.gen(function* () {
    const group = yield* ctx.repository.getGroup(command.groupId)
    if (group === null) return refusal('group-not-found', 'The group no longer exists.')
    if (group.status !== 'active') {
      return refusal('group-not-active', 'The group is no longer active.')
    }
    const title = command.title.trim()
    if (title.length === 0) {
      return refusal('invalid-selection', 'A group title cannot be empty.')
    }
    yield* ctx.repository.setGroupTitle(group.id, title)
    const reading = yield* publishGroup(ctx, group.id)
    return applied(reading?.kind === 'active' ? reading.summary : null, [])
  })
}
