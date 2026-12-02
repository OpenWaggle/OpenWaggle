import type { ResolvedAgentDefinitionSnapshot } from '@shared/types/agent-definition'
import type { ResolvedSessionExecutionProfile } from '@shared/types/session-lifecycle'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import { fallbackDefaultModel, resolveDefaultModel } from '@shared/utils/default-model-resolution'
import {
  type ProviderRestrictedModel,
  resolveModelWithinProviderRestriction,
  type ResolvedProviderRestriction,
} from '@shared/utils/provider-restriction'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import { SessionLifecyclePreparationError } from '../errors'
import { createLogger } from '../logger'
import type { ProviderServiceShape } from '../ports/provider-service'
import type { PrepareSessionLifecycleInput } from '../ports/session-lifecycle-preparation-service'
import {
  canonicalProjectPath,
  projectProviderRestriction,
} from '../application/project-provider-restriction'
import {
  buildLifecycleExecutionProfile,
  type ParentExecutionSelection,
} from './session-lifecycle-execution-profile'

const logger = createLogger('session-lifecycle-model')

function modelEnforcementError(operation: string, cause: unknown) {
  return new SessionLifecyclePreparationError({ operation, cause })
}

/** Launch and spawn start a Run at once, so they cannot proceed without a model. */
function requireRunModel(
  command: PrepareSessionLifecycleInput['request']['command'],
  modelId: string,
) {
  const startsRun = command.operation === 'launch' || command.operation === 'spawn'
  if (!startsRun || modelId.trim().length > 0) return Effect.void
  return Effect.fail(
    modelEnforcementError(
      'resolve-model',
      new Error(
        'No model is selected. Pass --model <provider/model>, or choose a model in the OpenWaggle desktop app.',
      ),
    ),
  )
}

/**
 * Resolves a new Session's model, then holds it to the project's provider restrictions (CONTEXT.md,
 * "Provider restriction"): a model the caller named is refused, a derived one resolves again
 * inside them, and a fork's model — the source Session's own — is always derived, never named.
 * Launch and spawn must still end with a model, or the request fails saying how to pick one.
 */
export function resolveSessionModels(input: {
  readonly command: PrepareSessionLifecycleInput['request']['command']
  readonly parent: ParentExecutionSelection | undefined
  readonly definition: ResolvedAgentDefinitionSnapshot | undefined
  /** Pi's global default thinking level, which a new Session starts from. */
  readonly thinkingLevel: ResolvedSessionExecutionProfile['thinkingLevel']
  readonly settings: Settings
  readonly projectPath: string
  readonly projectProviders: Readonly<Record<string, boolean | readonly string[]>> | undefined
  /** The project's shared default, the top-level `defaultModel` in its settings file. */
  readonly projectDefaultModel?: string
  /** Whether Pi reports a model available in the project, read only when a default is needed. */
  readonly isModelAvailable: Effect.Effect<(modelId: string) => boolean>
}) {
  return Effect.gen(function* () {
    const restriction = yield* projectProviderRestriction({
      settings: input.settings,
      projectPath: input.projectPath,
      projectProviders: input.projectProviders,
    })
    const builtProfile = buildLifecycleExecutionProfile({
      command: input.command,
      defaults: {
        selectedModel: yield* lifecycleDefaultModel(input, restriction),
        thinkingLevel: input.thinkingLevel,
      },
      parent: input.parent,
      definition: input.definition,
    })
    // A fork carries its source Session's resolved snapshot as its definition: this request named
    // none of it, so a model pinned there is derived and resolves again instead of refusing.
    const forking = input.command.operation === 'fork'
    const namedByCaller = !forking && input.command.specialization?.modelId !== undefined
    const namedByDefinition = !forking && input.definition?.model !== undefined
    const resolution: ProviderRestrictedModel = resolveModelWithinProviderRestriction({
      modelId: builtProfile.modelId,
      named: namedByCaller || namedByDefinition,
      restriction,
      enabledModels: input.settings.enabledModels,
    })
    if (resolution.kind === 'refused') {
      return yield* Effect.fail(
        modelEnforcementError('enforce-provider-restriction', new Error(resolution.message)),
      )
    }
    const profile: ResolvedSessionExecutionProfile = {
      ...builtProfile,
      modelId: resolution.modelId,
    }
    yield* requireRunModel(input.command, profile.modelId)
    const forkModelId =
      input.command.operation === 'fork'
        ? yield* enforceForkModel(
            input.parent?.profile.modelId ?? input.settings.selectedModel,
            restriction,
            input.settings.enabledModels,
          )
        : undefined
    return { profile, forkModelId }
  })
}

/**
 * The model a lifecycle falls back to. A named, Agent definition or inherited model outranks every
 * default, so the project's defaults are resolved only when none exists.
 */
function lifecycleDefaultModel(
  input: Parameters<typeof resolveSessionModels>[0],
  restriction: ResolvedProviderRestriction,
) {
  const specialization =
    input.command.operation === 'fork' ? undefined : input.command.specialization
  const namedOrInherited =
    specialization?.modelId ?? input.definition?.model ?? input.parent?.profile.modelId
  return namedOrInherited === undefined
    ? defaultModelForProject({ ...input, restriction })
    : Effect.succeed(input.settings.selectedModel)
}

/**
 * The deliberate default a new Session in the project starts on when nothing names a model
 * (ADR 0074): this person's project default, the project's shared one, the app-wide Default model,
 * then OpenWaggle's built-in model.
 */
function defaultModelForProject(input: {
  readonly settings: Settings
  readonly projectPath: string
  readonly projectDefaultModel?: string
  readonly isModelAvailable: Effect.Effect<(modelId: string) => boolean>
  readonly restriction: ResolvedProviderRestriction
}) {
  return Effect.gen(function* () {
    const projectKey = yield* canonicalProjectPath(input.projectPath)
    const personal = input.settings.selectedModelsByProject[projectKey]
    const isAvailable = yield* input.isModelAvailable
    const resolution = resolveDefaultModel({
      ...(personal === undefined ? {} : { personal }),
      ...(input.projectDefaultModel === undefined ? {} : { shared: input.projectDefaultModel }),
      appWide: input.settings.selectedModel,
      builtIn: DEFAULT_SETTINGS.selectedModel,
      isAvailable,
      restriction: input.restriction,
    })
    return (
      resolution.modelId ??
      fallbackDefaultModel({
        appWide: input.settings.selectedModel,
        enabledModels: input.settings.enabledModels,
        isAvailable,
        restriction: input.restriction,
      })
    )
  })
}

/** A fork's model is the source Session's own, so it is derived, never named: it resolves again
 * inside the fork's project, and only a project with no allowed enabled model fails the fork. */
function enforceForkModel(
  modelId: string,
  restriction: ResolvedProviderRestriction,
  enabledModels: readonly string[],
) {
  return Effect.suspend(() => {
    const resolution: ProviderRestrictedModel = resolveModelWithinProviderRestriction({
      modelId,
      named: false,
      restriction,
      enabledModels,
    })
    return resolution.kind === 'refused'
      ? Effect.fail(
          modelEnforcementError('enforce-provider-restriction', new Error(resolution.message)),
        )
      : Effect.succeed(resolution.modelId)
  })
}

/**
 * Whether Pi reports a model available in the project, which a deliberate default must be
 * (ADR 0074). A catalog that cannot be read, or reads empty, proves nothing unavailable, so every
 * default stands, as the renderer's `catalogAvailability` treats a catalog not yet loaded.
 */
export function projectModelAvailability(providers: ProviderServiceShape, projectPath: string) {
  return providers.getAll(projectPath).pipe(
    Effect.map((catalog) => {
      const available = new Set(
        catalog.flatMap((provider) =>
          provider.models.filter((model) => model.available).map((model) => model.id),
        ),
      )
      return (modelId: string) => catalog.length === 0 || available.has(modelId)
    }),
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        logger.warn('Could not read the provider catalog to check default models', {
          projectPath,
          cause: Cause.pretty(cause),
        })
        return () => true
      }),
    ),
  )
}
