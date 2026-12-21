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
import { createExtensionMemoryProvider } from './extension-memory-provider'
import { publishMemoryProviderChanges } from './memory-provider-change-events'

const COMB_NAME = 'Comb'
const COMB_DESCRIPTION = "OpenWaggle's own notes, kept as Markdown files on this computer."

function settingsUnavailable(cause: unknown) {
  return new MemoryProviderError('unavailable', 'Settings could not be read.', { cause })
}

/** Host pins kept in the `memoryProviderPins` Setting. */
export function settingsHostPins(settings: SettingsServiceShape) {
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
      Effect.gen(function* () {
        const current = (yield* settings.get()).memoryProviderPins
        const provider = current[providerKey] ?? {}
        const set = memoryPinSetKey(scope)
        yield* settings.update({
          memoryProviderPins: {
            ...current,
            [providerKey]: { ...provider, [set]: { ...provider[set], [rawId]: load } },
          },
        })
      }).pipe(Effect.mapError(settingsUnavailable)),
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
