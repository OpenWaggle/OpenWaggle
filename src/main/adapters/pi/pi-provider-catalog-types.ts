import type { CredentialInfo } from '@earendil-works/pi-ai'
import type { AgentSessionServices, ModelRuntime } from '@earendil-works/pi-coding-agent'
import type { ModelInputLimits } from '@shared/types/llm'
import type { ThinkingLevel } from '@shared/types/settings'

export interface ProviderModelRecord {
  readonly ref: string
  readonly provider: string
  readonly id: string
  readonly name: string
  readonly available: boolean
  readonly reasoning: boolean
  readonly availableThinkingLevels: readonly ThinkingLevel[]
  readonly input: readonly ('text' | 'image')[]
  readonly inputLimits?: ModelInputLimits
  readonly contextWindow: number
  readonly maxTokens: number
  readonly api: string
  /** A virtual model routes each request to a physical model (Pi virtual models). */
  readonly virtual: boolean
}

export interface ProviderCatalogRecord {
  readonly provider: string
  readonly models: readonly ProviderModelRecord[]
}

export interface PiExtensionLoadErrorRecord {
  readonly path: string
  readonly error: string
}

export interface ProviderCatalogSnapshot {
  /** False when Pi's provider availability had not settled: some providers may read signed out. */
  readonly availabilitySettled: boolean
  readonly providers: readonly ProviderCatalogRecord[]
  readonly providerNames: ReadonlyMap<string, string>
  readonly apiKeyProviders: ReadonlySet<string>
  readonly oauthProviders: ReadonlySet<string>
  readonly credentials: ReadonlyMap<string, CredentialInfo>
  readonly configuredAuthProviders: ReadonlySet<string>
  /** Pi's own default model id of each signed-in provider that has one (`pi-default-models.ts`). */
  readonly defaultModels: ReadonlyMap<string, string>
  readonly extensionLoadErrors: readonly PiExtensionLoadErrorRecord[]
}

export type PiModel = NonNullable<ReturnType<ModelRuntime['getModel']>>

export interface PiModelRuntime {
  readonly model: PiModel
}

export interface PiProjectModelRuntime extends PiModelRuntime {
  readonly services: AgentSessionServices
  /** Set when the selected model did not resolve and the fallback model is used, in Pi's words. */
  readonly modelFallbackMessage?: string
}
