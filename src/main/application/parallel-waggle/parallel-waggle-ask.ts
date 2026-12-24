/**
 * Ask other models (v1.1, decisions 4 to 7): a Parallel Waggle that starts from an existing
 * Session. The Session joins the group as an Attempt, so Fuse and Keep cover it. Each new Attempt
 * is a fork of it just before the message, in a worktree of its own that starts from that turn's
 * checkpoint (ADR 0011), and gets the message again on its own model.
 *
 * The forks are made before the group is written, each under a key derived from the command's, so
 * a replay finds the Sessions the first try made. Then the group and its members are inserted in
 * one transaction and the message goes to every new Attempt.
 */
import { MAX_ATTEMPTS_PER_GROUP, MIN_ATTEMPTS_PER_GROUP } from '@shared/constants/parallel-waggle'
import {
  ParallelWaggleGroupId,
  ParallelWaggleMemberId,
  SupportedModelId,
} from '@shared/types/brand'
import type {
  AskOtherModelsCommand,
  ParallelWaggleMemberWorkspace,
  ParallelWaggleOutcome,
} from '@shared/types/parallel-waggle'
import { DEFAULT_THINKING_LEVEL, type ThinkingLevel } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import {
  type ParallelWaggleAskSource,
  refuseAskSource,
} from '../../domain/parallel-waggle/parallel-waggle-ask-source'
import { groupTitleFromPrompt } from '../../domain/parallel-waggle/parallel-waggle-rollup'
import type {
  ParallelWaggleGroupRecord,
  ParallelWaggleMemberRecord,
} from '../../ports/parallel-waggle-group-repository'
import { callerHold, refusal, type ParallelWaggleContext } from './parallel-waggle-context'
import {
  archiveForks,
  forkAttempts,
  resendUnsent,
  startAttempts,
} from './parallel-waggle-ask-forks'
import { answerWithGroup } from './parallel-waggle-create'
import type { ParallelWaggleCommandCaller } from '../../ports/parallel-waggle-service'
import { refuseUnusableModels, plannedAttempts } from './parallel-waggle-plan'
import { endGroup } from './parallel-waggle-publish'

function sourceWorkspace(source: ParallelWaggleAskSource) {
  const workspace: ParallelWaggleMemberWorkspace =
    source.workspace === 'worktree'
      ? 'worktree'
      : source.workspace === 'chat-folder'
        ? 'chat-folder'
        : 'shared-folder'
  return workspace
}

/** Where the new Attempts start: the turn's checkpoint, else the project's current commit. */
function resolveBase(ctx: ParallelWaggleContext, source: ParallelWaggleAskSource) {
  return Effect.gen(function* () {
    if (source.projectPath === null) return { ref: null, commit: null } as const
    if (source.checkpointCommit !== null) {
      return { ref: null, commit: source.checkpointCommit } as const
    }
    const base = yield* ctx.workspaces.resolveBase(source.projectPath)
    return base ?? null
  })
}

function refuseAsk(
  ctx: ParallelWaggleContext,
  command: AskOtherModelsCommand,
  source: ParallelWaggleAskSource,
  fusion: { readonly autoFuse: boolean; readonly fusionModel: SupportedModelId | null },
) {
  return Effect.gen(function* () {
    // Any member row holds the Session (`idx_parallel_waggle_members_session`), whatever its
    // membership or group status: a Kept or detached Attempt stays in its group's history.
    const member = yield* ctx.repository.findMemberBySession(source.sessionId)
    const group = member === null ? null : yield* ctx.repository.getGroup(member.groupId)
    const holding =
      member === null
        ? null
        : member.membership === 'active' && group?.status === 'active'
          ? ('active' as const)
          : ('history' as const)
    const refused = refuseAskSource(source, holding)
    if (refused !== null) return refusal(refused.code, refused.message)
    if (source.model === null) {
      return refusal('source-not-eligible', 'That Session has no model to join the group with.')
    }
    const attempts = command.models.reduce((total, entry) => total + entry.attempts, 0)
    if (1 + attempts < MIN_ATTEMPTS_PER_GROUP || 1 + attempts > MAX_ATTEMPTS_PER_GROUP) {
      return refusal(
        'invalid-attempt-count',
        `The Session counts as one Attempt, so ask between 1 and ${String(MAX_ATTEMPTS_PER_GROUP - 1)} more.`,
      )
    }
    if (fusion.autoFuse && fusion.fusionModel === null) {
      return refusal('fusion-model-required', 'Automatic Fusion needs a Fusion model.')
    }
    const { projectPath } = source
    if (projectPath !== null && !(yield* ctx.admission.projectAvailable(projectPath))) {
      return refusal('project-unavailable', 'The project folder is not available.')
    }
    const models = command.models.map((entry) => entry.model)
    return yield* refuseUnusableModels(
      ctx,
      projectPath,
      fusion.fusionModel === null ? models : [...models, fusion.fusionModel],
    )
  })
}

/** The Session the command starts from, as the group's first Attempt. */
function joinedMember(
  ctx: ParallelWaggleContext,
  input: {
    readonly command: AskOtherModelsCommand
    readonly source: ParallelWaggleAskSource
    readonly model: SupportedModelId
    readonly groupId: ParallelWaggleGroupId
  },
) {
  const now = ctx.now()
  const member: ParallelWaggleMemberRecord = {
    id: ParallelWaggleMemberId(ctx.newId()),
    groupId: input.groupId,
    sessionId: input.source.sessionId,
    commandKey: input.command.idempotencyKey,
    role: 'attempt',
    model: input.model,
    thinkingLevel: input.source.thinkingLevel ?? DEFAULT_THINKING_LEVEL,
    index: 0,
    workspace: sourceWorkspace(input.source),
    fusion: null,
    launchPrompt: null,
    launchAttachmentIds: [],
    state: 'preparing',
    membership: 'active',
    createdAt: now,
    updatedAt: now,
  }
  return member
}

function groupRecord(
  ctx: ParallelWaggleContext,
  input: {
    readonly command: AskOtherModelsCommand
    readonly source: ParallelWaggleAskSource
    readonly message: { readonly text: string }
    readonly base: { readonly ref: string | null; readonly commit: string | null }
    readonly fusion: {
      readonly autoFuse: boolean
      readonly fusionModel: string | null
      readonly fusionThinkingLevel: ThinkingLevel
    }
    readonly groupId: ParallelWaggleGroupId
    readonly caller: ParallelWaggleCommandCaller | undefined
  },
) {
  const now = ctx.now()
  const { command, source, message, base, fusion } = input
  const record: ParallelWaggleGroupRecord = {
    id: input.groupId,
    idempotencyKey: command.idempotencyKey,
    projectPath: source.projectPath,
    title: command.title ?? groupTitleFromPrompt(message.text, false),
    promptText: message.text,
    promptAttachmentIds: [],
    baseRef: base.ref,
    baseCommit: base.commit,
    workspace: 'separate-worktrees',
    autoFuse: fusion.autoFuse,
    fusionModel: fusion.fusionModel === null ? null : SupportedModelId(fusion.fusionModel),
    fusionThinkingLevel: fusion.fusionThinkingLevel,
    autoFusionState: 'waiting',
    autoFusionClaimedAt: null,
    autoFusionMemberId: null,
    ...callerHold(input.caller),
    status: 'active',
    createdAt: now,
    updatedAt: now,
  }
  return record
}

export function askOtherModels(
  ctx: ParallelWaggleContext,
  command: AskOtherModelsCommand,
  lock: <A>(groupId: ParallelWaggleGroupId, effect: Effect.Effect<A>) => Effect.Effect<A>,
  replay: (groupId: ParallelWaggleGroupId) => Effect.Effect<ParallelWaggleOutcome>,
  caller?: ParallelWaggleCommandCaller,
) {
  return Effect.gen(function* () {
    const earlier = yield* ctx.repository.findGroupByKey(command.idempotencyKey)
    if (earlier !== null) {
      return yield* lock(
        earlier.id,
        Effect.gen(function* () {
          if (earlier.status === 'active') yield* resendUnsent(ctx, earlier)
          return yield* replay(earlier.id)
        }),
      )
    }
    const source = yield* ctx.sessions
      .askSource({
        sessionId: command.sessionId,
        ...(command.messageNodeId === undefined ? {} : { messageNodeId: command.messageNodeId }),
      })
      .pipe(Effect.orDie)
    if (source === null) return refusal('source-not-eligible', 'That Session does not exist.')
    const defaults = yield* ctx.settings.getDefaults()
    const fusion = command.fusion ?? defaults
    const refused = yield* refuseAsk(ctx, command, source, fusion)
    if (refused !== null) return refused
    const { message, model } = source
    if (message === null || model === null) {
      return refusal('message-not-found', 'The Session has no message of yours to ask about.')
    }
    const base = yield* resolveBase(ctx, source)
    if (base === null || (source.projectPath !== null && base.commit === null)) {
      return refusal(
        'workspace-unavailable',
        'Each Attempt needs its own worktree, which needs a Git repository with a commit.',
      )
    }
    const groupId = ParallelWaggleGroupId(ctx.newId())
    const joined = joinedMember(ctx, { command, source, model, groupId })
    const planned = plannedAttempts({
      ctx,
      groupId,
      commandKey: command.idempotencyKey,
      selections: command.models,
      firstIndex: 1,
      workspace: source.projectPath === null ? 'chat-folder' : 'worktree',
      attachmentSets: [],
      launchPrompt: message.text,
    })
    const forks = yield* forkAttempts(ctx, {
      command,
      source,
      message,
      baseCommit: base.commit,
      members: planned,
      hold: callerHold(caller),
    })
    if ('refused' in forks) return refusal('workspace-unavailable', forks.refused)
    const created = forks.forked.map(({ member, sessionId }) => ({ ...member, sessionId }))
    const record = groupRecord(ctx, { command, source, message, base, fusion, groupId, caller })
    return yield* lock(
      groupId,
      Effect.gen(function* () {
        const forkIds = forks.forked.map((entry) => entry.sessionId)
        // The check and the insert share a transaction, so two asks on one Session cannot both win;
        // the forks made for the one that lost, or that failed, are archived.
        const inserted = yield* ctx.repository
          .insertGroup(record, [joined, ...created])
          .pipe(Effect.onError(() => archiveForks(ctx, forkIds)))
        if (!inserted) {
          yield* archiveForks(ctx, forkIds)
          return refusal('source-not-eligible', 'That Session joined another Parallel Waggle.')
        }
        const failure = yield* startAttempts(ctx, record, forks.forked)
        if (failure !== null && created.length > 0) {
          const active = (yield* ctx.repository.listMembers(groupId)).filter(
            (member) => member.membership === 'active',
          )
          if (active.length < MIN_ATTEMPTS_PER_GROUP) {
            yield* endGroup(ctx, record, 'dissolved')
            // Nothing of the ask stays: a member row would hold the source Session, and keep a
            // later ask from it out (`idx_parallel_waggle_members_session`).
            yield* ctx.repository.deleteGroup(groupId)
            return refusal('model-unavailable', failure)
          }
        }
        return yield* answerWithGroup(ctx, groupId, [
          joined.id,
          ...created.map((member) => member.id),
        ])
      }),
    )
  })
}
