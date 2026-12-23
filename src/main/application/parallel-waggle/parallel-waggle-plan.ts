/**
 * What a create or add-attempt command plans before any Session exists (ADR 0100): the refusals it
 * earns, the group record, and the planned members, each without a Session.
 */
import {
  MAX_ATTEMPTS_PER_GROUP,
  MAX_MEMBERS_PER_GROUP,
  MIN_ATTEMPTS_PER_GROUP,
} from '@shared/constants/parallel-waggle'
import {
  ParallelWaggleGroupId,
  ParallelWaggleMemberId,
  SupportedModelId,
} from '@shared/types/brand'
import type {
  AddParallelWaggleAttemptCommand,
  CreateParallelWaggleGroupCommand,
  LineupModel,
  ParallelWaggleMemberWorkspace,
} from '@shared/types/parallel-waggle'
import * as Effect from 'effect/Effect'
import { groupTitleFromPrompt } from '../../domain/parallel-waggle/parallel-waggle-rollup'
import type {
  ParallelWaggleGroupRecord,
  ParallelWaggleMemberRecord,
} from '../../ports/parallel-waggle-group-repository'
import type { ParallelWaggleCommandCaller } from '../../ports/parallel-waggle-service'
import { refusal, type ParallelWaggleContext } from './parallel-waggle-context'

export function memberWorkspace(
  projectPath: string | null,
  mode: ParallelWaggleGroupRecord['workspace'],
) {
  if (projectPath === null) return 'chat-folder'
  return mode === 'shared-folder' ? 'shared-folder' : 'worktree'
}

export function plannedAttempts(input: {
  readonly ctx: ParallelWaggleContext
  readonly groupId: ParallelWaggleGroupId
  readonly commandKey: string
  readonly selections: readonly LineupModel[]
  readonly firstIndex: number
  readonly workspace: ParallelWaggleMemberWorkspace
  readonly attachmentSets: readonly (readonly string[])[]
  readonly variantLabel?: string | null
  readonly launchPrompt?: string | null
}) {
  const now = input.ctx.now()
  const members: ParallelWaggleMemberRecord[] = []
  for (const selection of input.selections) {
    for (let copy = 0; copy < selection.attempts; copy += 1) {
      const index = input.firstIndex + members.length
      members.push({
        id: ParallelWaggleMemberId(input.ctx.newId()),
        groupId: input.groupId,
        sessionId: null,
        commandKey: input.commandKey,
        role: 'attempt',
        model: selection.model,
        thinkingLevel: selection.thinkingLevel,
        index,
        workspace: input.workspace,
        fusion: null,
        ...(input.variantLabel ? { variantLabel: input.variantLabel } : {}),
        launchPrompt: input.launchPrompt ?? null,
        launchAttachmentIds: input.attachmentSets[members.length] ?? [],
        state: 'preparing',
        membership: 'active',
        createdAt: now,
        updatedAt: now,
      })
    }
  }
  return members
}

function createSelections(command: CreateParallelWaggleGroupCommand) {
  return command.variants && command.variants.length > 0
    ? command.variants.flatMap((variant) => variant.models)
    : command.models
}

function totalAttempts(selections: readonly LineupModel[]) {
  return selections.reduce((total, selection) => total + selection.attempts, 0)
}

/** The first refusal among the models, or null when every one may run in the project. */
export function refuseUnusableModels(
  ctx: ParallelWaggleContext,
  projectPath: string | null,
  models: readonly SupportedModelId[],
) {
  return Effect.gen(function* () {
    for (const model of new Set(models)) {
      const check = yield* ctx.admission.checkModel({ model, projectPath })
      if (check.status === 'refused') return refusal(check.code, check.message)
    }
    return null
  })
}

/** The refusal a create command earns before any Session exists, or null when it may go on. */
function refuseCreateCommand(
  ctx: ParallelWaggleContext,
  command: CreateParallelWaggleGroupCommand,
  fusion: { readonly autoFuse: boolean; readonly fusionModel: SupportedModelId | null },
) {
  return Effect.gen(function* () {
    const selections = createSelections(command)
    const attempts = totalAttempts(selections)
    if (attempts < MIN_ATTEMPTS_PER_GROUP || attempts > MAX_ATTEMPTS_PER_GROUP) {
      return refusal('invalid-attempt-count', 'A Parallel Waggle runs between 2 and 16 Attempts.')
    }
    if (fusion.autoFuse && fusion.fusionModel === null) {
      return refusal('fusion-model-required', 'Automatic Fusion needs a Fusion model.')
    }
    const { projectPath } = command
    if (projectPath !== null && !(yield* ctx.admission.projectAvailable(projectPath))) {
      return refusal('project-unavailable', 'The project folder is not available.')
    }
    const models = selections.map((entry) => entry.model)
    return yield* refuseUnusableModels(
      ctx,
      projectPath,
      fusion.fusionModel === null ? models : [...models, fusion.fusionModel],
    )
  })
}

function buildGroupRecord(input: {
  readonly ctx: ParallelWaggleContext
  readonly command: CreateParallelWaggleGroupCommand
  readonly caller: ParallelWaggleCommandCaller | undefined
  readonly workspace: ParallelWaggleGroupRecord['workspace']
  readonly base: { readonly ref: string | null; readonly commit: string } | null
  readonly fusion: {
    readonly autoFuse: boolean
    readonly fusionModel: SupportedModelId | null
    readonly fusionThinkingLevel: ParallelWaggleGroupRecord['fusionThinkingLevel']
  }
}) {
  const { ctx, command, caller, workspace, base, fusion } = input
  const now = ctx.now()
  const primaryPrompt = command.variants?.[0]?.prompt ?? command.prompt
  const text = primaryPrompt.text
  return {
    id: ParallelWaggleGroupId(ctx.newId()),
    idempotencyKey: command.idempotencyKey,
    projectPath: command.projectPath,
    title: command.title ?? groupTitleFromPrompt(text, primaryPrompt.attachments.length > 0),
    promptText: text,
    promptAttachmentIds: [],
    baseRef: base?.ref ?? null,
    baseCommit: base?.commit ?? null,
    workspace,
    autoFuse: fusion.autoFuse,
    fusionModel: fusion.fusionModel === null ? null : SupportedModelId(fusion.fusionModel),
    fusionThinkingLevel: fusion.fusionThinkingLevel,
    autoFusionState: 'waiting',
    autoFusionClaimedAt: null,
    autoFusionMemberId: null,
    authorizationCeiling: caller?.authorizationCeiling ?? null,
    status: 'active',
    createdAt: now,
    updatedAt: now,
  } as const satisfies ParallelWaggleGroupRecord
}

/** Validates a create command and answers the group record and members it would write. */
export function planGroup(
  ctx: ParallelWaggleContext,
  command: CreateParallelWaggleGroupCommand,
  caller?: ParallelWaggleCommandCaller,
) {
  return Effect.gen(function* () {
    const defaults = yield* ctx.settings.getDefaults()
    const fusion = command.fusion ?? defaults
    const refused = yield* refuseCreateCommand(ctx, command, fusion)
    if (refused !== null) return refused
    const attempts = totalAttempts(createSelections(command))
    const { projectPath } = command
    const workspace = command.workspace ?? defaults.workspace
    const base = projectPath === null ? null : yield* ctx.workspaces.resolveBase(projectPath)
    if (projectPath !== null && workspace === 'separate-worktrees' && base === null) {
      return refusal(
        'workspace-unavailable',
        'Separate worktrees need a Git repository with a commit. Run the Attempts in the shared folder instead.',
      )
    }
    return {
      group: buildGroupRecord({ ctx, command, caller, workspace, base, fusion }),
      attempts,
    }
  })
}

export function refuseAddAttempt(
  ctx: ParallelWaggleContext,
  group: ParallelWaggleGroupRecord,
  command: AddParallelWaggleAttemptCommand,
  existing: readonly ParallelWaggleMemberRecord[],
) {
  return Effect.gen(function* () {
    const variantCount = group.variants?.length ?? 0
    if (variantCount > 1 && command.variantLabel === undefined) {
      return refusal('invalid-selection', 'Choose which prompt variant to add the model to.')
    }
    if (
      command.variantLabel !== undefined &&
      variantCount > 0 &&
      !group.variants?.some((variant) => variant.label === command.variantLabel)
    ) {
      return refusal('invalid-selection', 'That prompt variant does not exist in this group.')
    }
    const active = existing.filter((member) => member.membership === 'active')
    const attempts = active.filter((member) => member.role === 'attempt').length
    if (attempts + command.selection.attempts > MAX_ATTEMPTS_PER_GROUP) {
      return refusal('invalid-attempt-count', 'A Parallel Waggle runs at most 16 Attempts.')
    }
    if (existing.length + command.selection.attempts > MAX_MEMBERS_PER_GROUP) {
      return refusal('invalid-attempt-count', 'This group already holds as many members as it can.')
    }
    return yield* refuseUnusableModels(ctx, group.projectPath, [command.selection.model])
  })
}
