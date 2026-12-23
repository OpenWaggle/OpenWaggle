/**
 * Which Memory providers an operation uses (ADR 0097): Comb and every registered extension
 * provider the person turned on, that keeps the set asked for, and, for a cloud provider, that
 * slice 20's consent allows. A provider the consent holds back is skipped with a diagnostic.
 */
import { isMemoryProviderEnabled } from '@shared/domain/project-memory-settings'
import type { Settings } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import type { NoteScope } from '../../domain/memory/note'
import { noteProviderOf } from '../../domain/memory/note-provider-ids'
import { MemoryProviderError, type SkippedMemoryProvider } from '../../ports/memory-provider'
import type {
  CoordinatedMemoryProvider,
  MemoryCloudConsentShape,
} from '../../ports/memory-providers'

export type MemoryProviderChoices = Pick<
  Settings,
  'memoryProvidersEnabled' | 'memorySaveDestination'
>

export interface MemoryProviderCoordinatorOptions {
  readonly comb: CoordinatedMemoryProvider
  /** The extension providers registered now; read at each operation. */
  readonly extensions: () => readonly CoordinatedMemoryProvider[]
  /** The person's choices, read at each operation. */
  readonly choices: () => Effect.Effect<MemoryProviderChoices, MemoryProviderError>
  /** Slice 20's consent for cloud providers; without it, one turned on is used. */
  readonly cloudConsent?: MemoryCloudConsentShape
  readonly randomBytes?: (length: number) => Uint8Array
}

/** Whether a Session of `projectPath` is offered `provider`: a project's own provider is not shared. */
function offeredTo(provider: CoordinatedMemoryProvider, projectPath: string | null) {
  return provider.projectPath === undefined || provider.projectPath === projectPath
}

/** `options` for a Session of `projectPath`: the providers other projects registered are left out. */
export function offeredToProject(
  options: MemoryProviderCoordinatorOptions,
  projectPath: string | null,
) {
  const offered: MemoryProviderCoordinatorOptions = {
    ...options,
    extensions: () => options.extensions().filter((provider) => offeredTo(provider, projectPath)),
  }
  return offered
}

/** Comb first, then the extension providers by name, so merged notes keep a stable order. */
export function registeredProviders(options: MemoryProviderCoordinatorOptions) {
  const extensions = [...options.extensions()].sort(
    (left, right) => left.name.localeCompare(right.name) || left.key.localeCompare(right.key),
  )
  return [options.comb, ...extensions]
}

export function findProvider(options: MemoryProviderCoordinatorOptions, providerKey: string) {
  return registeredProviders(options).find((provider) => provider.key === providerKey)
}

/** The provider that holds the note `id` names, by its ID. */
export function ownerOf(options: MemoryProviderCoordinatorOptions, id: string) {
  const reference = noteProviderOf(id)
  return reference === null ? undefined : findProvider(options, reference.providerKey)
}

function consents(options: MemoryProviderCoordinatorOptions, provider: CoordinatedMemoryProvider) {
  if (provider.storageKind !== 'cloud' || options.cloudConsent === undefined) {
    return Effect.succeed(true)
  }
  return options.cloudConsent.allows({
    key: provider.key,
    name: provider.name,
    storageKind: 'cloud',
  })
}

/** The provider, or why this operation may not use it. */
export function usable(
  options: MemoryProviderCoordinatorOptions,
  provider: CoordinatedMemoryProvider,
) {
  return consents(options, provider).pipe(
    Effect.flatMap((allowed) =>
      allowed
        ? Effect.succeed(provider)
        : Effect.fail(
            new MemoryProviderError(
              'unavailable',
              `${provider.name} keeps notes in the cloud and is waiting for your consent.`,
            ),
          ),
    ),
  )
}

export interface ActiveProviders {
  readonly providers: readonly CoordinatedMemoryProvider[]
  readonly skipped: readonly SkippedMemoryProvider[]
}

/**
 * The providers that are on, for `scope` when given; `providerKey` narrows to one registered
 * provider, on or off, as a copy between providers names it.
 */
export function activeProviders(
  options: MemoryProviderCoordinatorOptions,
  scope?: NoteScope,
  providerKey?: string,
) {
  return Effect.gen(function* () {
    const choices = yield* options.choices()
    const candidates = registeredProviders(options).filter(
      (provider) =>
        (providerKey === undefined
          ? isMemoryProviderEnabled(choices.memoryProvidersEnabled, provider.key)
          : provider.key === providerKey) &&
        (scope === undefined || provider.scopes.includes(scope.kind)),
    )
    const providers: CoordinatedMemoryProvider[] = []
    const skipped: SkippedMemoryProvider[] = []
    for (const provider of candidates) {
      const checked = yield* Effect.result(usable(options, provider))
      if (checked._tag === 'Success') {
        providers.push(provider)
        continue
      }
      skipped.push({
        providerKey: provider.key,
        name: provider.name,
        reason: checked.failure.message,
      })
    }
    const active: ActiveProviders = { providers, skipped }
    return active
  })
}

/** The provider new notes go to, or why none can take them. */
export function saveDestination(options: MemoryProviderCoordinatorOptions) {
  return Effect.gen(function* () {
    const { memorySaveDestination } = yield* options.choices()
    const destination = findProvider(options, memorySaveDestination)
    if (destination === undefined) {
      return yield* Effect.fail(
        new MemoryProviderError(
          'unavailable',
          'The place new notes are saved to is not running. Choose another in Settings > Memory.',
        ),
      )
    }
    return destination
  })
}
