import {
  ParallelWaggleGroupId,
  ParallelWaggleMemberId,
  SessionId,
  SupportedModelId,
} from '@shared/types/brand'
import type { ProviderInfo } from '@shared/types/llm'
import type {
  ParallelWaggleAttemptMember,
  ParallelWaggleFusionMember,
  ParallelWaggleGroupSummary,
} from '@shared/types/parallel-waggle'
import { DEFAULT_SETTINGS } from '@shared/types/settings'

export const OPUS = SupportedModelId('anthropic/claude-opus-4')
export const GPT = SupportedModelId('openai/gpt-5')
export const GEMINI = SupportedModelId('google/gemini-3')

export const GROUP_ID = ParallelWaggleGroupId('group-1')

const AUTH = {
  configured: true,
  source: 'api-key',
  apiKeyConfigured: true,
  apiKeySource: 'api-key',
  oauthConnected: false,
  supportsApiKey: true,
  supportsOAuth: false,
} as const

function provider(id: string, displayName: string, models: readonly [string, string][]) {
  return {
    provider: id,
    displayName,
    auth: AUTH,
    models: models.map(([modelId, name]) => ({
      id: SupportedModelId(`${id}/${modelId}`),
      modelId,
      name,
      provider: id,
      available: true,
      availableThinkingLevels: ['low', 'medium', 'high'],
    })),
  } satisfies ProviderInfo
}

export const PROVIDER_MODELS: ProviderInfo[] = [
  provider('anthropic', 'Anthropic', [['claude-opus-4', 'Opus 4']]),
  provider('openai', 'OpenAI', [['gpt-5', 'GPT-5']]),
  provider('google', 'Google', [['gemini-3', 'Gemini 3']]),
]

/** Settings that enable every model of the catalog above, as the model picker offers them. */
export const ENABLED_SETTINGS = {
  ...DEFAULT_SETTINGS,
  selectedModel: OPUS,
  enabledModels: [OPUS, GPT, GEMINI],
}

interface MemberOverrides {
  readonly state?: ParallelWaggleAttemptMember['state']
  readonly diff?: ParallelWaggleAttemptMember['diff']
  readonly replyExcerpt?: string | null
  readonly durationMs?: number | null
  readonly costUsd?: number | null
  readonly variantLabel?: string
}

function memberFields(id: string, model: typeof OPUS, index: number, overrides: MemberOverrides) {
  return {
    id: ParallelWaggleMemberId(id),
    groupId: GROUP_ID,
    sessionId: SessionId(`session-${id}`),
    title: `Retry failed uploads (${id})`,
    model,
    thinkingLevel: 'medium',
    index,
    state: overrides.state ?? 'done',
    workspace: 'worktree',
    diff: overrides.diff === undefined ? { additions: 12, deletions: 3, files: 2 } : overrides.diff,
    startedAt: 1_000,
    durationMs: overrides.durationMs === undefined ? 252_000 : overrides.durationMs,
    costUsd: overrides.costUsd === undefined ? 0.19 : overrides.costUsd,
    replyExcerpt: overrides.replyExcerpt === undefined ? `Reply of ${id}.` : overrides.replyExcerpt,
  } as const
}

export function attempt(
  id: string,
  model: typeof OPUS,
  index: number,
  overrides: MemberOverrides = {},
) {
  return {
    ...memberFields(id, model, index, overrides),
    role: 'attempt',
    ...(overrides.variantLabel === undefined ? {} : { variantLabel: overrides.variantLabel }),
  } satisfies ParallelWaggleAttemptMember
}

export function fusion(id: string, model: typeof OPUS, overrides: MemberOverrides = {}) {
  return {
    ...memberFields(id, model, 0, overrides),
    role: 'fusion',
    fusion: { mode: 'code', sourceMemberIds: [] },
  } satisfies ParallelWaggleFusionMember
}

/** A group of three finished Attempts (Opus, GPT, Gemini); `members` replaces the lot. */
export function createGroup(overrides: Partial<ParallelWaggleGroupSummary> = {}) {
  return {
    id: GROUP_ID,
    title: 'Retry failed uploads',
    promptExcerpt: 'Retry failed uploads with backoff.',
    projectPath: '/tmp/openwaggle-project',
    baseRef: 'main',
    baseCommit: 'abc1234',
    workspace: 'separate-worktrees',
    autoFuse: false,
    fusionModel: null,
    fusionThinkingLevel: 'medium',
    status: 'done',
    createdAt: 1_000,
    updatedAt: 2_000,
    members: [attempt('a1', OPUS, 0), attempt('a2', GPT, 1), attempt('a3', GEMINI, 2)],
    ...overrides,
  } satisfies ParallelWaggleGroupSummary
}
