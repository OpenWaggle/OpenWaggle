/**
 * Creates a Parallel Waggle group and fans its Attempts out, adds Attempts to a group, and
 * launches planned members (ADR 0100). The group and its members are written first, each member
 * without a Session. A launch goes through the Session lifecycle's `launch`, keyed by the member,
 * so a Host that stops part way finishes the fan-out at its next start as a replay.
 */
import * as Effect from 'effect/Effect'
import { createLogger } from '../../logger'
import type {
  ParallelWaggleGroupRecord,
  ParallelWaggleMemberRecord,
} from '../../ports/parallel-waggle-group-repository'
import type { ParallelWaggleContext } from './parallel-waggle-context'

const logger = createLogger('parallel-waggle')
const LAUNCH_CONCURRENCY = 4
/** A Fusion's Session title: `Fusion: ` and the group's title, cut to this many characters. */
const FUSION_TITLE_MAX_LENGTH = 120

export type MemberLaunch =
  | { readonly status: 'launched' }
  | { readonly status: 'refused'; readonly message: string }
  /** The Host could not launch it now; it stays planned and is launched again. */
  | { readonly status: 'deferred' }

/** The key that makes a member's launch a replay, so a restart never launches it twice. */
export function memberLaunchKey(memberId: string) {
  return `parallel-waggle:${memberId}`
}

function launchWorkspace(group: ParallelWaggleGroupRecord, member: ParallelWaggleMemberRecord) {
  if (member.workspace === 'chat-folder') return { kind: 'chat-folder' } as const
  if (member.workspace === 'shared-folder') return { kind: 'shared-folder' } as const
  return group.baseCommit === null
    ? null
    : ({ kind: 'worktree', baseCommit: group.baseCommit } as const)
}

/** Launches a planned member's Session through the Session lifecycle, and records it. */
export function launchMember(
  ctx: ParallelWaggleContext,
  group: ParallelWaggleGroupRecord,
  member: ParallelWaggleMemberRecord,
) {
  return Effect.gen(function* () {
    if (member.sessionId !== null) return { status: 'launched' } as const satisfies MemberLaunch
    const workspace = launchWorkspace(group, member)
    if (workspace === null) {
      return {
        status: 'refused',
        message: 'The group has no base commit to start a worktree from.',
      } as const satisfies MemberLaunch
    }
    const outcome = yield* Effect.result(
      ctx.sessions.launch({
        idempotencyKey: memberLaunchKey(member.id),
        projectPath: group.projectPath,
        workspace,
        model: member.model,
        thinkingLevel: member.thinkingLevel,
        prompt: member.launchPrompt ?? group.promptText,
        attachmentIds: member.launchAttachmentIds,
        ...(member.fusion === null
          ? {}
          : { title: `Fusion: ${group.title}`.slice(0, FUSION_TITLE_MAX_LENGTH) }),
      }),
    )
    if (outcome._tag === 'Failure') {
      logger.warn('A Parallel Waggle member could not be launched now', {
        memberId: member.id,
        error: outcome.failure.message,
      })
      return { status: 'deferred' } as const satisfies MemberLaunch
    }
    if (outcome.success.status === 'refused') {
      return { status: 'refused', message: outcome.success.message } as const satisfies MemberLaunch
    }
    yield* ctx.repository.setMemberSession(member.id, outcome.success.sessionId)
    return { status: 'launched' } as const satisfies MemberLaunch
  })
}

export function launchMembers(
  ctx: ParallelWaggleContext,
  group: ParallelWaggleGroupRecord,
  members: readonly ParallelWaggleMemberRecord[],
) {
  return Effect.forEach(
    members,
    (member) => launchMember(ctx, group, member).pipe(Effect.map((launch) => ({ member, launch }))),
    { concurrency: LAUNCH_CONCURRENCY },
  )
}

/** Launches the group's planned members, those whose Session was never made (a restart, a retry). */
export function launchPlannedMembers(ctx: ParallelWaggleContext, group: ParallelWaggleGroupRecord) {
  return Effect.gen(function* () {
    const members = yield* ctx.repository.listMembers(group.id)
    const planned = members.filter(
      (member) => member.membership === 'active' && member.sessionId === null,
    )
    if (planned.length === 0) return
    const launched = yield* launchMembers(ctx, group, planned)
    yield* dropRefusedMembers(ctx, launched)
  })
}

/** A member the Host refused to launch never will be: it leaves the group as a failed attempt. */
export function dropRefusedMembers(
  ctx: ParallelWaggleContext,
  launched: readonly {
    readonly member: ParallelWaggleMemberRecord
    readonly launch: MemberLaunch
  }[],
) {
  return Effect.gen(function* () {
    const refused = launched.filter((entry) => entry.launch.status === 'refused')
    const ids = refused.map((entry) => entry.member.id)
    if (ids.length > 0) {
      for (const id of ids) yield* ctx.repository.setMemberState(id, 'failed')
      yield* ctx.repository.setMembership(ids, 'detached')
    }
    const first = refused[0]?.launch
    return first?.status === 'refused' ? first.message : null
  })
}

/** Makes one unbound copy of the prompt's attachments for each Attempt, and one the group keeps. */
export function copyPromptAttachments(
  ctx: ParallelWaggleContext,
  input: {
    readonly attachmentIds: readonly string[]
    readonly from: 'caller' | 'retained'
    readonly attempts: number
    readonly retainFor: 'group' | 'none'
  },
) {
  return Effect.gen(function* () {
    if (input.attachmentIds.length === 0) {
      return {
        sets: Array.from({ length: input.attempts }, () => []),
        kept: [],
      }
    }
    const sets = yield* ctx.sessions.copyAttachments({
      attachmentIds: input.attachmentIds,
      from: input.from,
      to: 'caller',
      copies: input.attempts,
    })
    const [kept = []] =
      input.retainFor === 'group'
        ? yield* ctx.sessions.copyAttachments({
            attachmentIds: input.attachmentIds,
            from: input.from,
            to: 'retained',
            copies: 1,
          })
        : []
    return { sets, kept }
  })
}
