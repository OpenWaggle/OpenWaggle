/**
 * The `start-fusion` command and the automatic Fusion (ADR 0100). A Fusion is an ordinary root
 * Session that starts at once and belongs to its group with role `fusion`.
 *
 * Answers mode synthesizes the selected replies in the project folder (or a Chat folder). Code mode
 * snapshots each selected Attempt's worktree to a hidden ref, starts a fresh managed worktree at
 * the group's base commit (the lifecycle runs project Setup as for any new worktree) and puts the
 * diffs in the prompt when they fit 10% of the Fusion model's context, else names the refs.
 */
import { MAX_MEMBERS_PER_GROUP } from '@shared/constants/parallel-waggle'
import { ParallelWaggleMemberId } from '@shared/types/brand'
import type {
  ParallelWaggleFusionMode,
  StartParallelWaggleFusionCommand,
} from '@shared/types/parallel-waggle'
import type { SupportedModelId } from '@shared/types/llm'
import type { ThinkingLevel } from '@shared/types/settings'
import type { ParallelWaggleCommandCaller } from '../../ports/parallel-waggle-service'
import * as Effect from 'effect/Effect'
import {
  fusionModeFor,
  isFinishedState,
  memberStateFromFacts,
} from '../../domain/parallel-waggle/parallel-waggle-rollup'
import type {
  ParallelWaggleGroupRecord,
  ParallelWaggleMemberRecord,
} from '../../ports/parallel-waggle-group-repository'
import type { ParallelWaggleSessionFacts } from '../../domain/parallel-waggle/parallel-waggle-session-facts'
import {
  buildFusionPrompt,
  diffsFitInline,
  FUSION_REPLY_CHARACTER_CAP,
  fusionDiffBudgetChars,
} from '../parallel-waggle-fusion-prompt'
import {
  narrowedGroup,
  refusal,
  saveGroupHold,
  type ParallelWaggleContext,
} from './parallel-waggle-context'
import { answerWithGroup, replayEarlierCommand } from './parallel-waggle-create'
import { dropRefusedMembers, launchMembers } from './parallel-waggle-launch'
import { refuseUnusableModels } from './parallel-waggle-plan'

/** One selected member with what its Session says now. */
export interface FusionSource {
  readonly record: ParallelWaggleMemberRecord
  readonly facts: ParallelWaggleSessionFacts
}

/** Where a Fusion's Session works. Code merges in a worktree of its own. */
function fusionWorkspace(group: ParallelWaggleGroupRecord, mode: ParallelWaggleFusionMode) {
  if (mode === 'code') return 'worktree' as const
  return group.projectPath === null ? ('chat-folder' as const) : ('shared-folder' as const)
}

function sourceLabel(record: ParallelWaggleMemberRecord) {
  if (record.fusion !== null) return `Fusion ${String(record.index + 1)}`
  const base = `Attempt ${String(record.index + 1)}`
  return record.variantLabel ? `${base} (Variant ${record.variantLabel})` : base
}

/** How many Attempts' replies are read from the Host at once. */
const REPLY_READ_CONCURRENCY = 4

function finishedState(facts: ParallelWaggleSessionFacts) {
  const state = memberStateFromFacts(facts)
  if (state === 'done' || state === 'failed' || state === 'stopped') return state
  return null
}

/** The changes of every source: a snapshot of its worktree, inline or as a ref. Null when one cannot be taken. */
function codeChanges(
  ctx: ParallelWaggleContext,
  group: ParallelWaggleGroupRecord,
  baseCommit: string,
  sources: readonly FusionSource[],
  contextWindow: number,
) {
  return Effect.gen(function* () {
    const snapshots = yield* Effect.forEach(sources, (source) =>
      Effect.gen(function* () {
        const workingPath = source.facts.worktreePath
        if (source.record.workspace !== 'worktree' || workingPath === null) return 'none' as const
        return yield* ctx.workspaces.snapshot({
          workingPath,
          sessionId: source.facts.sessionId,
          baseCommit,
        })
      }),
    )
    if (snapshots.includes(null)) return null
    const withChanges = snapshots.flatMap((snapshot) =>
      snapshot === 'none' || snapshot === null || !snapshot.hasChanges ? [] : [snapshot],
    )
    const budget = fusionDiffBudgetChars(contextWindow)
    const diffs = yield* Effect.forEach(withChanges, (snapshot) =>
      ctx.workspaces.readDiff({
        projectPath: group.projectPath ?? '',
        baseCommit,
        snapshotCommit: snapshot.commit,
        maxChars: budget,
      }),
    )
    const texts = diffs.map((diff) => (diff?.status === 'read' ? diff.text : null))
    const inline =
      texts.every((text) => text !== null) &&
      diffsFitInline(
        texts.map((text) => text?.length ?? 0),
        contextWindow,
      )
    let cursor = 0
    return snapshots.map((snapshot) => {
      if (snapshot === 'none' || snapshot === null || !snapshot.hasChanges) {
        return { kind: 'none' as const }
      }
      const text = texts[cursor]
      cursor += 1
      return inline && text !== null && text !== undefined
        ? { kind: 'inline' as const, diff: text }
        : { kind: 'ref' as const, ref: snapshot.ref, commit: snapshot.commit }
    })
  })
}

function sourceReplies(ctx: ParallelWaggleContext, sources: readonly FusionSource[]) {
  return Effect.forEach(
    sources,
    (source) =>
      ctx.sessions
        .lastReply({ sessionId: source.facts.sessionId, maxChars: FUSION_REPLY_CHARACTER_CAP + 1 })
        .pipe(Effect.catch(() => Effect.succeed(null))),
    { concurrency: REPLY_READ_CONCURRENCY },
  )
}

/**
 * Plans, writes and launches one Fusion over `sources` (at least two, all finished). The caller
 * holds the group's lock. Fusions after the first use the same path: any selection, any model.
 */
export function beginFusion(
  ctx: ParallelWaggleContext,
  input: {
    readonly group: ParallelWaggleGroupRecord
    readonly sources: readonly FusionSource[]
    readonly model: SupportedModelId
    readonly thinkingLevel: ThinkingLevel
    readonly commandKey: string
    /** The group's automatic Fusion: its member is recorded on the claim that planned it. */
    readonly automatic?: boolean
    /** The caller of the command: the group is held to its limits once the Fusion is accepted. */
    readonly caller?: ParallelWaggleCommandCaller
  },
) {
  return Effect.gen(function* () {
    const { group, sources } = input
    const unusable = yield* refuseUnusableModels(ctx, group.projectPath, [input.model])
    if (unusable !== null) return unusable
    const modelCheck = yield* ctx.admission.checkModel({
      model: input.model,
      projectPath: group.projectPath,
    })
    const contextWindow = modelCheck.status === 'ok' ? modelCheck.contextWindow : 0
    const diffs = yield* Effect.forEach(sources, (source) =>
      source.record.workspace === 'worktree' &&
      source.facts.worktreePath !== null &&
      group.baseCommit !== null
        ? ctx.workspaces.diffStats({
            workingPath: source.facts.worktreePath,
            baseCommit: group.baseCommit,
          })
        : Effect.succeed(null),
    )
    const mode = fusionModeFor({
      projectPath: group.projectPath,
      baseCommit: group.baseCommit,
      workspace: group.workspace,
      selectedDiffs: diffs,
    })
    const changes =
      mode === 'code' && group.baseCommit !== null
        ? yield* codeChanges(ctx, group, group.baseCommit, sources, contextWindow)
        : sources.map(() => ({ kind: 'none' as const }))
    if (changes === null) {
      return refusal(
        'workspace-unavailable',
        'An Attempt’s worktree could not be saved, so its changes cannot be fused.',
      )
    }
    const replies = yield* sourceReplies(ctx, sources)
    const existing = yield* ctx.repository.listMembers(group.id)
    if (existing.length >= MAX_MEMBERS_PER_GROUP) {
      return refusal('invalid-attempt-count', 'This group already holds as many members as it can.')
    }
    const fusionCount = existing.filter((member) => member.role === 'fusion').length
    const attempts = sources.map((source, position) => ({
      label: sourceLabel(source.record),
      model: source.record.model,
      thinkingLevel: source.record.thinkingLevel,
      state: finishedState(source.facts) ?? 'done',
      reply: replies[position] ?? null,
      change: changes[position] ?? { kind: 'none' as const },
    }))
    const prompt = buildFusionPrompt({
      mode,
      originalPrompt: group.promptText,
      ...(group.variants && group.variants.length > 1
        ? {
            variants: group.variants.map(({ label, promptText }) => ({
              label,
              promptText,
            })),
          }
        : {}),
      baseCommit: group.baseCommit,
      baseRef: group.baseRef,
      attempts,
    })
    const now = ctx.now()
    const member: ParallelWaggleMemberRecord = {
      id: ParallelWaggleMemberId(ctx.newId()),
      groupId: group.id,
      sessionId: null,
      commandKey: input.commandKey,
      role: 'fusion',
      model: input.model,
      thinkingLevel: input.thinkingLevel,
      index: fusionCount,
      workspace: fusionWorkspace(group, mode),
      fusion: { mode, sourceMemberIds: sources.map((source) => source.record.id) },
      launchPrompt: prompt,
      launchAttachmentIds: [],
      state: 'preparing',
      membership: 'active',
      createdAt: now,
      updatedAt: now,
    }
    // The launch runs under the caller's limits. The group keeps them only once the launch is
    // not refused: a launch the Host defers stays planned, and the sweep repeats it under them.
    const held = narrowedGroup(group, input.caller, 'create')
    yield* input.automatic === true
      ? ctx.repository.insertAutoFusionMember(member)
      : ctx.repository.insertMembers([member])
    const launched = yield* launchMembers(ctx, held, [member])
    const message = yield* dropRefusedMembers(ctx, launched)
    if (message !== null) return refusal('model-unavailable', message)
    yield* saveGroupHold(ctx, group, held)
    return yield* answerWithGroup(ctx, group.id, [member.id])
  })
}

/** Validates the selection of a `start-fusion` command and starts the Fusion. */
export function startFusion(
  ctx: ParallelWaggleContext,
  command: StartParallelWaggleFusionCommand,
  caller?: ParallelWaggleCommandCaller,
) {
  return Effect.gen(function* () {
    const group = yield* ctx.repository.getGroup(command.groupId)
    if (group === null) return refusal('group-not-found', 'The group no longer exists.')
    if (group.status !== 'active') {
      return refusal('group-not-active', 'The group is no longer active.')
    }
    const replay = yield* replayEarlierCommand(ctx, group, command.idempotencyKey)
    if (replay !== null) return replay
    const members = yield* ctx.repository.listMembers(group.id)
    const chosen = command.memberIds.map((id) =>
      members.find((member) => member.id === id && member.membership === 'active'),
    )
    const records = chosen.flatMap((member) => (member === undefined ? [] : [member]))
    if (records.length !== chosen.length) {
      return refusal('invalid-selection', 'Select finished members of this group.')
    }
    const sources: FusionSource[] = []
    for (const record of records) {
      if (record.sessionId === null) {
        return refusal('invalid-selection', 'Select finished members of this group.')
      }
      const facts = yield* ctx.sessions
        .facts(record.sessionId)
        .pipe(Effect.catch(() => Effect.succeed(null)))
      if (facts === null) return refusal('invalid-selection', 'A selected member no longer exists.')
      if (!isFinishedState(memberStateFromFacts(facts))) {
        return refusal('member-not-finished', 'Wait for the selected members to finish.')
      }
      sources.push({ record, facts })
    }
    return yield* beginFusion(ctx, {
      group,
      sources,
      model: command.model,
      thinkingLevel: command.thinkingLevel,
      commandKey: command.idempotencyKey,
      ...(caller === undefined ? {} : { caller }),
    })
  })
}
