/**
 * The Host's Memory provider (ADR 0097): Comb and every extension provider an active extension
 * registered and the person turned on, behind OpenWaggle's coordinator and secret scrubbing. The
 * extension registry is optional, read once when the layer is built: `runtime-memory-services.ts`
 * provides it to `MemoryServicesLive` for extension providers to run; without it only Comb does
 * (tests). Nothing here
 * loads an extension or calls a provider until an operation asks.
 */
import { Context, Layer } from 'effect'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as Semaphore from 'effect/Semaphore'
import { createMemoryProviderCoordinator } from '../../application/memory/memory-provider-coordinator'
import { withSecretScrubbing } from '../../application/memory/secret-scrubbing-memory-provider'
import type { NoteScope } from '../../domain/memory/note'
import { COMB_PROVIDER_KEY } from '../../domain/memory/note-provider-ids'
import {
  ExtensionMemoryProviderRegistry,
  type RegisteredExtensionMemoryProvider,
} from '../../ports/extension-memory-provider-registry'
import {
  MemoryProvider,
  MemoryProviderError,
  type MemoryProviderShape,
} from '../../ports/memory-provider'
import {
  type CoordinatedMemoryProvider,
  type MemoryHostPinsShape,
  MemoryProviderDirectory,
  memoryPinSetKey,
} from '../../ports/memory-providers'
import { SettingsService, type SettingsServiceShape } from '../../services/settings-service'
import type { Settings } from '@shared/types/settings'
import { createExtensionMemoryProvider } from './extension-memory-provider'
import { publishMemoryProviderChanges } from './memory-provider-change-events'

const COMB_NAME = 'Comb'
const COMB_DESCRIPTION = "OpenWaggle's own notes, kept as Markdown files on this computer."

function settingsUnavailable(cause: unknown) {
  return new MemoryProviderError('unavailable', 'Settings could not be read.', { cause })
}

/** The pins of every provider, as the `memoryProviderPins` Setting keeps them. */
type StoredPins = Settings['memoryProviderPins']

/**
 * Host pins kept in the `memoryProviderPins` Setting. A write reads the Setting, changes it and
 * writes it back, so writes go one at a time: two pins at once would each start from the same
 * Setting and the second would undo the first.
 */
export function settingsHostPins(settings: SettingsServiceShape) {
  const oneAtATime = Semaphore.makeUnsafe(1)
  const change = (mutate: (current: StoredPins) => StoredPins | null) =>
    oneAtATime.withPermits(1)(
      Effect.gen(function* () {
        const current = (yield* settings.get()).memoryProviderPins
        const next = mutate(current)
        if (next !== null) yield* settings.update({ memoryProviderPins: next })
      }).pipe(Effect.mapError(settingsUnavailable)),
    )
  const pins: MemoryHostPinsShape = {
    read: (providerKey) =>
      settings.get().pipe(
        Effect.map(
          (current) =>
            new Map(
              Object.entries(current.memoryProviderPins[providerKey] ?? {}).map(([set, loads]) => [
                set,
                new Map(Object.entries(loads)),
              ]),
            ),
        ),
        Effect.mapError(settingsUnavailable),
      ),
    write: (providerKey, scope: NoteScope, rawId, load) =>
      change((current) => {
        const provider = current[providerKey] ?? {}
        const set = memoryPinSetKey(scope)
        return {
          ...current,
          [providerKey]: { ...provider, [set]: { ...provider[set], [rawId]: load } },
        }
      }),
    prune: (providerKey, scope: NoteScope, existingRawIds) =>
      change((current) => {
        const set = memoryPinSetKey(scope)
        const loads = current[providerKey]?.[set]
        if (loads === undefined) return null
        const kept = Object.entries(loads).filter(([rawId]) => existingRawIds.has(rawId))
        if (kept.length === Object.keys(loads).length) return null
        const { [set]: _gone, ...otherSets } = current[providerKey] ?? {}
        const provider =
          kept.length === 0 ? otherSets : { ...otherSets, [set]: Object.fromEntries(kept) }
        const { [providerKey]: _provider, ...otherProviders } = current
        return Object.keys(provider).length === 0
          ? otherProviders
          : { ...otherProviders, [providerKey]: provider }
      }),
  }
  return pins
}

export function combCoordinatedProvider(provider: MemoryProviderShape) {
  const comb: CoordinatedMemoryProvider = {
    key: COMB_PROVIDER_KEY,
    name: COMB_NAME,
    description: COMB_DESCRIPTION,
    readOnly: false,
    storageKind: 'local',
    scopes: ['personal', 'project'],
    provider,
    status: () => Effect.succeed({ state: 'ready' }),
  }
  return comb
}

/** Each registration's provider, made once and kept while the registration object lives. */
function extensionProviders(
  listRegistered: () => readonly RegisteredExtensionMemoryProvider[],
  hostPins: MemoryHostPinsShape,
) {
  const made = new WeakMap<RegisteredExtensionMemoryProvider, CoordinatedMemoryProvider>()
  return () =>
    listRegistered().map((registered) => {
      const known = made.get(registered)
      if (known !== undefined) return known
      const created = createExtensionMemoryProvider({ registered, hostPins })
      made.set(registered, created)
      return created
    })
}

/** `MemoryProvider` and `MemoryProviderDirectory` over one coordinator, with Comb given. */
export function memoryProvidersLayer(
  comb: Effect.Effect<MemoryProviderShape, never, SettingsService>,
) {
  return Layer.effectContext(
    Effect.gen(function* () {
      const settings = yield* SettingsService
      const registry = yield* Effect.serviceOption(ExtensionMemoryProviderRegistry)
      // The layer lives as long as the Host, so the subscription is never dropped.
      if (Option.isSome(registry)) publishMemoryProviderChanges(registry.value)
      const listRegistered = Option.isSome(registry)
        ? () => registry.value.listRegistered()
        : () => []
      const coordinator = createMemoryProviderCoordinator({
        comb: combCoordinatedProvider(yield* comb),
        extensions: extensionProviders(listRegistered, settingsHostPins(settings)),
        choices: () => settings.get().pipe(Effect.mapError(settingsUnavailable)),
      })
      return Context.make(MemoryProvider, withSecretScrubbing(coordinator.provider)).pipe(
        Context.add(MemoryProviderDirectory, coordinator.directory),
      )
    }),
  )
}
