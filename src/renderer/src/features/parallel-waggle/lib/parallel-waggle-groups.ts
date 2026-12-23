import type { SupportedModelId } from '@shared/types/brand'
import { generateDisplayName, parseModelRef, type ProviderInfo } from '@shared/types/llm'
import type {
  ParallelWaggleAttemptMember,
  ParallelWaggleFusionMember,
  ParallelWaggleFusionMode,
  ParallelWaggleGroupSummary,
  ParallelWaggleKeepOutcome,
  ParallelWaggleMember,
  ParallelWaggleOutcome,
  ParallelWaggleWorkspaceMode,
} from '@shared/types/parallel-waggle'
import { DEFAULT_THINKING_LEVEL, type ThinkingLevel } from '@shared/types/settings'

/*
 * What the renderer derives from a Parallel Waggle group the Host publishes (ADR 0100). The Host
 * owns the roll-up; these helpers only read it.
 */

const WORKSPACE_LABEL: Record<ParallelWaggleWorkspaceMode, string> = {
  'separate-worktrees': 'Separate worktrees',
  'shared-folder': 'Shared folder',
}

export function workspaceLabel(workspace: ParallelWaggleWorkspaceMode) {
  return WORKSPACE_LABEL[workspace]
}

export function isAttempt(member: ParallelWaggleMember): member is ParallelWaggleAttemptMember {
  return member.role === 'attempt'
}

export function isFusion(member: ParallelWaggleMember): member is ParallelWaggleFusionMember {
  return member.role === 'fusion'
}

/** The Fusions of a group, newest first, as the Host orders them. */
export function fusionsOf(group: ParallelWaggleGroupSummary) {
  return group.members.filter(isFusion)
}

/** The Attempts of a group, by `index`. */
export function attemptsOf(group: ParallelWaggleGroupSummary) {
  return [...group.members.filter(isAttempt)].sort((left, right) => left.index - right.index)
}

/** Whether a member has finished its work: it can be fused or kept as it is. */
export function memberIsDone(member: ParallelWaggleMember) {
  return member.state === 'done'
}

export function finishedAttemptCount(group: ParallelWaggleGroupSummary) {
  return attemptsOf(group).filter(memberIsDone).length
}

export function groupOfSession(
  groups: readonly ParallelWaggleGroupSummary[],
  sessionId: string | null,
) {
  if (sessionId === null) return undefined
  return groups.find((group) =>
    group.members.some((member) => String(member.sessionId) === sessionId),
  )
}

export function memberOfSession(group: ParallelWaggleGroupSummary, sessionId: string | null) {
  if (sessionId === null) return undefined
  return group.members.find((member) => String(member.sessionId) === sessionId)
}

/** The distinct providers of a group's members, in member order, for its icon stack. */
export function groupProviders(group: ParallelWaggleGroupSummary) {
  const providers = new Set<string>()
  for (const member of group.members) {
    const provider = parseModelRef(member.model)?.provider
    if (provider !== undefined) providers.add(provider)
  }
  return [...providers]
}

export function memberProvider(member: Pick<ParallelWaggleMember, 'model'>) {
  // A canonical `provider/model` reference, which the Host schema guarantees.
  return parseModelRef(member.model)?.provider ?? ''
}

/** The catalog's name for a model, else one made from its reference. */
export function modelName(providerModels: readonly ProviderInfo[], model: SupportedModelId) {
  for (const group of providerModels) {
    const found = group.models.find((candidate) => candidate.id === model)
    if (found) return found.name.trim() || found.modelId
  }
  return generateDisplayName(parseModelRef(model)?.modelId ?? model)
}

/** The thinking levels the catalog lists for a model, or undefined when it is not listed. */
export function modelThinkingLevels(
  providerModels: readonly ProviderInfo[],
  model: SupportedModelId,
) {
  for (const group of providerModels) {
    const found = group.models.find((candidate) => candidate.id === model)
    if (found) return found.availableThinkingLevels
  }
  return undefined
}

/** The wanted level when the model has it, else the highest it does have. */
export function thinkingLevelFor(
  available: readonly ThinkingLevel[] | undefined,
  wanted: ThinkingLevel = DEFAULT_THINKING_LEVEL,
) {
  if (!available || available.length === 0 || available.includes(wanted)) return wanted
  return available.at(-1) ?? wanted
}

/** How a Fusion of the selected Attempts builds its answer, as the bar words it. */
export function fusionModeFor(
  group: ParallelWaggleGroupSummary,
  selected: readonly ParallelWaggleAttemptMember[],
) {
  const canMergeCode =
    group.projectPath !== null &&
    group.baseCommit !== null &&
    group.workspace === 'separate-worktrees' &&
    selected.some((member) => (member.diff?.files ?? 0) > 0)
  const mode: ParallelWaggleFusionMode = canMergeCode ? 'code' : 'answers'
  return mode
}

const FUSION_MODE_LABEL: Record<ParallelWaggleFusionMode, string> = {
  code: 'Code fusion · fresh worktree',
  answers: 'Answers',
}

export function fusionModeLabel(mode: ParallelWaggleFusionMode) {
  return FUSION_MODE_LABEL[mode]
}

/**
 * A refusal is an answer the person can act on, such as `not-implemented` from a Host that has no
 * group service yet: it becomes the error the command reports, shown like every other failed command.
 */
export function appliedOrThrow<Outcome extends ParallelWaggleOutcome | ParallelWaggleKeepOutcome>(
  outcome: Outcome,
) {
  if (isApplied(outcome)) return outcome
  const refusal: ParallelWaggleOutcome | ParallelWaggleKeepOutcome = outcome
  throw new Error(refusal.status === 'refused' ? refusal.message : 'The group could not do that.')
}

function isApplied<Outcome extends { readonly status: string }>(
  outcome: Outcome,
): outcome is Extract<Outcome, { readonly status: 'applied' }> {
  return outcome.status === 'applied'
}

/** A group's members in the order the sidebar and the switcher list them: Fusions, then Attempts. */
export function orderedMembers(group: ParallelWaggleGroupSummary) {
  return [...fusionsOf(group), ...attemptsOf(group)]
}
