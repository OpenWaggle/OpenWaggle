/**
 * Settings > Memory's providers (ADR 0097): Comb and every extension Memory provider, registered
 * or only declared by a manifest, with whether each is ready, on and where new notes go; and the
 * changes the page makes. The write destination must be a provider that is on and can be written
 * to: the Settings store refuses turning it off, and this refuses a read-only or unknown one.
 */
import { isMemoryProviderEnabled } from '@shared/domain/memory-providers'
import type {
  MemoryProvidersPage,
  MemoryProvidersUpdate,
  MemoryProvidersUpdateResult,
  MemoryProviderView,
} from '@shared/types/memory-providers'
import type { Settings } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import { COMB_PROVIDER_KEY } from '../../domain/memory/note-provider-ids'
import { createLogger } from '../../logger'
import type { DeclaredExtensionMemoryProvider } from '../../ports/extension-memory-provider-registry'
import {
  type CoordinatedMemoryProvider,
  DeclaredMemoryProviderCatalog,
  MemoryProviderDirectory,
} from '../../ports/memory-providers'
import { SettingsService } from '../../services/settings-service'

const logger = createLogger('memory')

type ProviderChoices = Pick<Settings, 'memoryProvidersEnabled' | 'memorySaveDestination'>

function choiceFields(key: string, choices: ProviderChoices) {
  return {
    enabled: isMemoryProviderEnabled(choices.memoryProvidersEnabled, key),
    isDestination: choices.memorySaveDestination === key,
  }
}

function registeredView(provider: CoordinatedMemoryProvider, choices: ProviderChoices) {
  return provider.status().pipe(
    Effect.map((status) => {
      const view: MemoryProviderView = {
        key: provider.key,
        name: provider.name,
        ...(provider.description === undefined ? {} : { description: provider.description }),
        ...(provider.extensionId === undefined ? {} : { extensionId: provider.extensionId }),
        ...(provider.extensionName === undefined ? {} : { extensionName: provider.extensionName }),
        registered: true,
        status,
        readOnly: provider.readOnly,
        storageKind: provider.storageKind,
        scopes: provider.scopes,
        ...choiceFields(provider.key, choices),
        ...(provider.settingsSectionId === undefined
          ? {}
          : { settingsSectionId: provider.settingsSectionId }),
      }
      return view
    }),
  )
}

function declaredView(declared: DeclaredExtensionMemoryProvider, choices: ProviderChoices) {
  const entry = declared.manifestEntry
  const view: MemoryProviderView = {
    key: declared.key,
    name: entry.name,
    ...(entry.description === undefined ? {} : { description: entry.description }),
    extensionId: declared.extensionId,
    extensionName: declared.extensionName,
    registered: false,
    status: { state: 'not-running' },
    readOnly: entry.readOnly === true,
    storageKind: entry.storageKind,
    scopes: entry.scopes,
    ...choiceFields(declared.key, choices),
    ...(entry.settingsSectionId === undefined
      ? {}
      : { settingsSectionId: entry.settingsSectionId }),
  }
  return view
}

function declaredProviders() {
  return Effect.gen(function* () {
    const catalog = yield* Effect.serviceOption(DeclaredMemoryProviderCatalog)
    if (Option.isNone(catalog)) return []
    return yield* catalog.value.listDeclared()
  })
}

/** Comb first, then the rest by name. */
function inPageOrder(views: readonly MemoryProviderView[]) {
  return [...views].sort((left, right) => {
    if (left.key === COMB_PROVIDER_KEY) return -1
    if (right.key === COMB_PROVIDER_KEY) return 1
    return left.name.localeCompare(right.name) || left.key.localeCompare(right.key)
  })
}

/** The providers page; never fails on a provider's status, which reads as `unavailable`. */
export function listMemoryProviders() {
  return Effect.gen(function* () {
    const choices = yield* (yield* SettingsService).get()
    const directory = yield* Effect.serviceOption(MemoryProviderDirectory)
    const registered = Option.isSome(directory) ? yield* directory.value.registered() : []
    const registeredViews = yield* Effect.forEach(
      registered,
      (provider) => registeredView(provider, choices),
      { concurrency: 'unbounded' },
    )
    const known = new Set(registered.map((provider) => provider.key))
    const declared = (yield* declaredProviders())
      .filter((entry) => !known.has(entry.key))
      .map((entry) => declaredView(entry, choices))
    const page: MemoryProvidersPage = {
      providers: inPageOrder([...registeredViews, ...declared]),
      saveDestination: choices.memorySaveDestination,
    }
    return page
  })
}

function refused(message: string) {
  const result: MemoryProvidersUpdateResult = { kind: 'refused', message }
  return result
}

/** Why `update` cannot be made with the providers listed now, or undefined when it can. */
function refusalOf(update: MemoryProvidersUpdate, page: MemoryProvidersPage) {
  const provider = page.providers.find((candidate) => candidate.key === update.providerKey)
  if (provider === undefined) return 'OpenWaggle does not know this Memory provider.'
  if (update.operation === 'set-enabled') {
    if (!update.enabled && provider.isDestination) {
      return `${provider.name} is where new notes are saved, so it cannot be turned off. Choose another place to save notes first.`
    }
    return undefined
  }
  if (!provider.registered) return `${provider.name} is not running, so it cannot take notes now.`
  if (provider.readOnly) return `${provider.name} is read-only, so new notes cannot be saved there.`
  if (!provider.enabled) return `Turn ${provider.name} on before saving new notes there.`
  return undefined
}

function settingsChange(update: MemoryProvidersUpdate, current: ProviderChoices) {
  if (update.operation === 'set-destination') {
    return { memorySaveDestination: update.providerKey }
  }
  return {
    memoryProvidersEnabled: {
      ...current.memoryProvidersEnabled,
      [update.providerKey]: update.enabled,
    },
  }
}

/** Makes one change the providers page asked for; never fails. */
export function updateMemoryProviders(update: MemoryProvidersUpdate) {
  return Effect.gen(function* () {
    const settings = yield* SettingsService
    const page = yield* listMemoryProviders()
    const refusal = refusalOf(update, page)
    if (refusal !== undefined) return refused(refusal)
    yield* settings.update(settingsChange(update, yield* settings.get()))
    const done: MemoryProvidersUpdateResult = { kind: 'done', page: yield* listMemoryProviders() }
    return done
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        logger.warn('A change to the Memory providers failed', {
          operation: update.operation,
          error: error.message,
        })
        return refused(`Nothing changed: ${error.message}`)
      }),
    ),
  )
}
