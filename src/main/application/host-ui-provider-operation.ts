import { Schema } from '@shared/schema'
import { SupportedModelId } from '@shared/types/brand'
import { generateDisplayName, type ProviderCatalogScope } from '@shared/types/llm'
import * as Effect from 'effect/Effect'
import { ProviderService } from '../ports/provider-service'
import { ProviderUsageService } from '../ports/provider-usage-service'
import { validateProjectPath } from '../utils/project-path-validation'
import {
  requiredHostUiString,
  requireHostUiArgCount,
  TWO_ARGUMENTS,
} from './host-ui-operation-validation'
import { decodeSessionOperationArgument } from './host-ui-session-operation-validation'

/** `providers:get-usage`'s second argument: Refresh reads again even after a recent read. */
const providerUsageReadOptionsSchema = Schema.Struct({
  refresh: Schema.optionalKey(Schema.Boolean),
})

/**
 * Pi's provider catalog for the renderer. The `available` scope keeps every provider's metadata
 * and auth state, so the renderer still knows which providers exist, but only the models that can
 * run now. The full catalog (1,600 models in a fresh profile, 381 KB) used to cross the Host
 * connection and IPC on every launch for a composer that only offers available models
 * (renderer-load B14).
 */
export function getHostUiProviderModels(
  projectPath?: string | null,
  scope: ProviderCatalogScope = 'all',
) {
  return Effect.gen(function* () {
    const validatedProjectPath = yield* validateProjectPath(projectPath)
    const providerService = yield* ProviderService
    const providers = yield* providerService.getAll(validatedProjectPath)
    return [...providers].map((provider) => ({
      provider: provider.id,
      displayName: provider.displayName,
      apiKeyManagementUrl: provider.apiKeyManagementUrl,
      defaultModelId: provider.defaultModelId,
      auth: provider.auth,
      models: provider.models
        .flatMap((model) => (scope === 'available' && !model.available ? [] : [model]))
        .map((model) => ({
          id: SupportedModelId(model.id),
          modelId: model.modelId,
          name: model.name ?? generateDisplayName(model.modelId),
          provider: provider.id,
          available: model.available,
          availableThinkingLevels: model.availableThinkingLevels,
          ...(model.input === undefined ? {} : { input: [...model.input] }),
          ...(model.inputLimits === undefined ? {} : { inputLimits: model.inputLimits }),
          contextWindow: model.contextWindow,
          ...(model.virtual ? { virtual: true } : {}),
        })),
    }))
  })
}

/**
 * The Session Summary's Usage section (#511, ADR 0091): the provider's usage as normalized rows,
 * or null when OpenWaggle has no reader for it. The credential is read and sent here, in the
 * Session Host, and never crosses to the window.
 */
export function getHostUiProviderUsage(args: readonly unknown[]) {
  return Effect.gen(function* () {
    yield* requireHostUiArgCount(args, 1, TWO_ARGUMENTS)
    const providerId = yield* requiredHostUiString(args[0], 'Provider')
    const options =
      args[1] === undefined
        ? {}
        : yield* decodeSessionOperationArgument(providerUsageReadOptionsSchema, args[1])
    const usage = yield* ProviderUsageService
    return yield* usage.read(providerId, options)
  })
}
