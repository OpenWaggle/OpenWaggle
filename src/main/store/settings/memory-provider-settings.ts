/**
 * The Memory provider Settings (ADR 0097): `memoryProvidersEnabled` (which providers are on, by
 * key; Comb on and extension providers off unless listed), `memorySaveDestination` (the provider
 * new notes go to, Comb by default) and `memoryProviderPins` (pins OpenWaggle keeps for providers
 * that cannot pin a note themselves). The write destination is always on: a change that would turn
 * it off, or point it at a provider that is off, is refused here, whoever asks for it. Whether the
 * destination can be written to is the Memory host's check, since only it sees the providers.
 */
import { COMB_MEMORY_PROVIDER_KEY } from '@shared/constants/memory'
import { isMemoryProviderEnabled } from '@shared/domain/memory-providers'
import { NOTE_LOAD_KINDS } from '@shared/constants/memory'
import type { MemoryProviderPins, MemoryProvidersEnabled, NoteLoadKind } from '@shared/types/memory'
import type { Settings } from '@shared/types/settings'
import {
  SETTINGS_KEY_MEMORY_PROVIDER_PINS,
  SETTINGS_KEY_MEMORY_PROVIDERS_ENABLED,
  SETTINGS_KEY_MEMORY_SAVE_DESTINATION,
} from './keys'
import { appendChangedSetting, type SettingsPatchWrite } from './settings-patch-writes'

/** The refusal a change gets when it would leave new notes going to a provider that is off. */
export class MemorySaveDestinationOffError extends Error {
  constructor(providerKey: string) {
    super(
      `${providerKey} is where new notes are saved, so it cannot be turned off. Choose another place to save notes first.`,
    )
    this.name = 'MemorySaveDestinationOffError'
  }
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function resolveEnabled(raw: unknown) {
  if (!isRecord(raw)) return {}
  const enabled: MemoryProvidersEnabled = Object.fromEntries(
    Object.entries(raw).filter(
      (entry): entry is [string, boolean] => entry[0] !== '' && typeof entry[1] === 'boolean',
    ),
  )
  return enabled
}

function resolveDestination(raw: unknown) {
  return typeof raw === 'string' && raw !== '' ? raw : COMB_MEMORY_PROVIDER_KEY
}

function isLoadKind(value: unknown): value is NoteLoadKind {
  return NOTE_LOAD_KINDS.some((kind) => kind === value)
}

function resolveNoteLoads(raw: unknown) {
  if (!isRecord(raw)) return {}
  return Object.fromEntries(
    Object.entries(raw).filter((entry): entry is [string, NoteLoadKind] => isLoadKind(entry[1])),
  )
}

function resolvePins(raw: unknown) {
  if (!isRecord(raw)) return {}
  const pins: MemoryProviderPins = Object.fromEntries(
    Object.entries(raw).flatMap(([providerKey, sets]) =>
      isRecord(sets)
        ? [
            [
              providerKey,
              Object.fromEntries(
                Object.entries(sets).map(([set, loads]) => [set, resolveNoteLoads(loads)]),
              ),
            ] as const,
          ]
        : [],
    ),
  )
  return pins
}

/** Refuses a destination that is off, which would leave saves going nowhere the person chose. */
function checkDestinationOn(enabled: MemoryProvidersEnabled, destination: string) {
  if (!isMemoryProviderEnabled(enabled, destination)) {
    throw new MemorySaveDestinationOffError(destination)
  }
}

export function resolveStoredMemoryProviderSettings(storedSettings: {
  readonly [SETTINGS_KEY_MEMORY_PROVIDERS_ENABLED]?: unknown
  readonly [SETTINGS_KEY_MEMORY_SAVE_DESTINATION]?: unknown
  readonly [SETTINGS_KEY_MEMORY_PROVIDER_PINS]?: unknown
}) {
  const enabled = resolveEnabled(storedSettings[SETTINGS_KEY_MEMORY_PROVIDERS_ENABLED])
  const destination = resolveDestination(storedSettings[SETTINGS_KEY_MEMORY_SAVE_DESTINATION])
  return {
    memoryProvidersEnabled: enabled,
    // A stored pair that disagrees (written by hand) saves to Comb rather than to a provider that
    // is off; nothing is written back.
    memorySaveDestination: isMemoryProviderEnabled(enabled, destination)
      ? destination
      : COMB_MEMORY_PROVIDER_KEY,
    memoryProviderPins: resolvePins(storedSettings[SETTINGS_KEY_MEMORY_PROVIDER_PINS]),
  }
}

export function resolveNextMemoryProviderSettings(current: Settings, partial: Partial<Settings>) {
  const enabled =
    partial.memoryProvidersEnabled === undefined
      ? current.memoryProvidersEnabled
      : resolveEnabled(partial.memoryProvidersEnabled)
  const destination =
    partial.memorySaveDestination === undefined
      ? current.memorySaveDestination
      : resolveDestination(partial.memorySaveDestination)
  if (partial.memoryProvidersEnabled !== undefined || partial.memorySaveDestination !== undefined) {
    checkDestinationOn(enabled, destination)
  }
  return {
    memoryProvidersEnabled: enabled,
    memorySaveDestination: destination,
    memoryProviderPins:
      partial.memoryProviderPins === undefined
        ? current.memoryProviderPins
        : resolvePins(partial.memoryProviderPins),
  }
}

export function appendMemoryProviderSettingsWrites(
  writes: SettingsPatchWrite[],
  partial: Partial<Settings>,
  next: Settings,
) {
  appendChangedSetting(
    writes,
    partial.memoryProvidersEnabled !== undefined,
    SETTINGS_KEY_MEMORY_PROVIDERS_ENABLED,
    next.memoryProvidersEnabled,
  )
  appendChangedSetting(
    writes,
    partial.memorySaveDestination !== undefined,
    SETTINGS_KEY_MEMORY_SAVE_DESTINATION,
    next.memorySaveDestination,
  )
  appendChangedSetting(
    writes,
    partial.memoryProviderPins !== undefined,
    SETTINGS_KEY_MEMORY_PROVIDER_PINS,
    next.memoryProviderPins,
  )
}
