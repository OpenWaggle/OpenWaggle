/**
 * The Host's Memory provider (ADR 0097): Comb and every extension provider an active extension
 * registered and the person turned on, behind OpenWaggle's coordinator and secret scrubbing, plus
 * manifest-declared provider discovery and coalesced `memory-providers-changed` Host events.
 */
import type { Settings } from '@shared/types/settings'
import { Context, Layer } from 'effect'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as Semaphore from 'effect/Semaphore'
import { createMemoryProviderCoordinator } from '../../application/memory/memory-provider-coordinator'
import { withSecretScrubbing } from '../../application/memory/secret-scrubbing-memory-provider'
import type { NoteScope } from '../../domain/memory/note'
import { COMB_PROVIDER_KEY } from '../../domain/memory/note-provider-ids'
import type { DiscoveredExtensionPackage } from '../../extensions/types'
import { createLogger } from '../../logger'
import {
  type DeclaredExtensionMemoryProvider,
  type ExtensionMemoryProviderChangeEvent,
  ExtensionMemoryProviderRegistry,
  type ExtensionMemoryProviderRegistryShape,
  extensionMemoryProviderKey,
  type RegisteredExtensionMemoryProvider,
} from '../../ports/extension-host-capabilities'
import { ExtensionPackageDiscovery } from '../../ports/extension-manager-service'
import {
  MemoryProvider,
  MemoryProviderError,
  type MemoryProviderShape,
} from '../../ports/memory-provider'
import {
  type CoordinatedMemoryProvider,
  DeclaredMemoryProviderCatalog,
  type MemoryHostPinsShape,
  MemoryProviderDirectory,
  memoryPinSetKey,
} from '../../ports/memory-providers'
import { SettingsService, type SettingsServiceShape } from '../../services/settings-service'
import { publishSessionHostEvent } from '../../session-host/session-host-events'
import { createExtensionMemoryProvider } from './extension-memory-provider'

const logger = createLogger('memory')
const COMB_NAME = 'Comb'
const COMB_DESCRIPTION = "OpenWaggle's own notes, kept as Markdown files on this computer."
const COALESCE_MS = 250

function settingsUnavailable(cause: unknown) {
  return new MemoryProviderError('unavailable', 'Settings could not be read.', { cause })
}

type StoredPins = Settings['memoryProviderPins']

/** Every provider each package's manifest declares. */
export function declaredMemoryProviders(packages: readonly DiscoveredExtensionPackage[]) {
  return packages.flatMap((extension) => {
    const manifest = extension.manifest
    if (manifest === null) return []
    return (manifest.contributions?.memoryProviders ?? []).map((entry) => {
      const declared: DeclaredExtensionMemoryProvider = {
        key: extensionMemoryProviderKey(manifest.id, entry.id),
        extensionId: manifest.id,
        extensionName: manifest.name,
        packageScope: extension.scope.kind,
        ...(extension.scope.kind === 'project' ? { projectPath: extension.scope.projectPath } : {}),
        manifestEntry: entry,
      }
      return declared
    })
  })
}

/** The providers the extensions installed for every project declare. */
export const DeclaredMemoryProviderCatalogLive = Layer.effect(
  DeclaredMemoryProviderCatalog,
  Effect.gen(function* () {
    const discovery = yield* ExtensionPackageDiscovery
    return {
      listDeclared: () =>
        discovery.listPackages({ projectPath: null }).pipe(
          Effect.map(declaredMemoryProviders),
          Effect.catch((error) =>
            Effect.sync(() => {
              logger.warn('The declared Memory providers could not be read', {
                error: error.message,
              })
              const none: readonly DeclaredExtensionMemoryProvider[] = []
              return none
            }),
          ),
        ),
    }
  }),
)

export function publishMemoryProviderChanges(
  registry: Pick<ExtensionMemoryProviderRegistryShape, 'subscribe'>,
  coalesceMs: number = COALESCE_MS,
) {
  const pending = new Map<string, ExtensionMemoryProviderChangeEvent>()
  let timer: ReturnType<typeof setTimeout> | undefined
  const flush = () => {
    timer = undefined
    const changes = [...pending.values()]
    pending.clear()
    for (const change of changes) {
      publishSessionHostEvent({
        kind: 'memory-providers-changed',
        change: change.kind,
        ...(change.key === undefined ? {} : { providerKey: change.key }),
      })
    }
  }
  const unsubscribe = registry.subscribe((event) => {
    pending.set(`${event.kind}:${event.key ?? ''}`, event)
    timer ??= setTimeout(flush, coalesceMs)
  })
  return () => {
    unsubscribe()
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    pending.clear()
  }
}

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
