/**
 * ProviderService port — domain-owned interface for provider resolution.
 */

import type { ModelInputLimits, ProviderAuthInfo } from '@shared/types/llm'
import type { Provider, ThinkingLevel } from '@shared/types/settings'
import { Context, type Effect } from 'effect'
import type { ProviderLookupError } from '../errors'

export interface ProviderModelCapabilities {
  readonly id: string
  readonly modelId: string
  readonly name?: string
  readonly available: boolean
  readonly reasoning: boolean
  readonly availableThinkingLevels: readonly ThinkingLevel[]
  readonly input?: readonly ('text' | 'image')[]
  /** Provider input limits declared by Pi for this model (ADR 0068 amendment). */
  readonly inputLimits?: ModelInputLimits
  readonly contextWindow: number
  readonly maxTokens: number
  /** A virtual model picks a physical model for each request. */
  readonly virtual?: boolean
}

export interface ProviderCapabilities {
  readonly id: Provider
  readonly displayName: string
  readonly auth: ProviderAuthInfo
  readonly models: readonly ProviderModelCapabilities[]
  readonly testModel: string
  readonly apiKeyManagementUrl?: string
  /** Pi's own default model id of a signed-in provider, when Pi has one. */
  readonly defaultModelId?: string
}

export interface ProviderServiceShape {
  readonly get: (
    providerId: string,
    projectPath?: string | null,
  ) => Effect.Effect<ProviderCapabilities | undefined>
  readonly getAll: (projectPath?: string | null) => Effect.Effect<readonly ProviderCapabilities[]>
  readonly getProviderForModel: (
    modelId: string,
    projectPath?: string | null,
  ) => Effect.Effect<ProviderCapabilities, ProviderLookupError>
  readonly isKnownModel: (modelId: string, projectPath?: string | null) => Effect.Effect<boolean>
}

export class ProviderService extends Context.Service<ProviderService, ProviderServiceShape>()(
  '@openwaggle/ProviderService',
) {}
