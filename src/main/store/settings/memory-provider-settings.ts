/**
 * The Memory provider Settings (ADR 0097): `memoryProvidersEnabled` (which providers are on, by
 * key; Comb on and extension providers off unless listed), `memorySaveDestination` (the provider
 * new notes go to, Comb by default) and `memoryProviderPins` (pins OpenWaggle keeps for providers
 * that cannot pin a note themselves), and `extensionOpenUrlSchemesAllowed` (the note link schemes
 * the person allowed each extension to open in another app, Q53). The write destination is always on: a change that would turn
 * it off, or point it at a provider that is off, is refused here, whoever asks for it. Whether the
 * destination can be written to is the Memory host's check, since only it sees the providers.
 */
import { COMB_MEMORY_PROVIDER_KEY } from '@shared/constants/memory'
import { isMemoryProviderEnabled } from '@shared/domain/project-memory-settings'
import { NOTE_LOAD_KINDS } from '@shared/constants/memory'
import { safeDecodeUnknown, Schema } from '@shared/schema'
import type { MemoryProviderPins, MemoryProvidersEnabled } from '@shared/types/memory'
import type { Settings } from '@shared/types/settings'
import {
  SETTINGS_KEY_EXTENSION_OPEN_URL_SCHEMES_ALLOWED,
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

const enabledSchema = Schema.Record(Schema.String, Schema.Boolean)
const pinsSchema = Schema.Record(
  Schema.String,
  Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.Literals(NOTE_LOAD_KINDS))),
)

/** The stored switches, or none when they were written in a shape OpenWaggle never writes. */
function resolveEnabled(raw: unknown) {
  const decoded = safeDecodeUnknown(enabledSchema, raw)
  const enabled: MemoryProvidersEnabled = decoded.success
    ? Object.fromEntries(Object.entries(decoded.data).filter(([key]) => key !== ''))
    : {}
  return enabled
}

function resolveDestination(raw: unknown) {
  return typeof raw === 'string' && raw !== '' ? raw : COMB_MEMORY_PROVIDER_KEY
}

/** The stored pins, or none when they were written in a shape OpenWaggle never writes. */
function resolvePins(raw: unknown) {
  const decoded = safeDecodeUnknown(pinsSchema, raw)
  const pins: MemoryProviderPins = decoded.success ? decoded.data : {}
  return pins
}

const schemesAllowedSchema = Schema.Record(Schema.String, Schema.Array(Schema.String))

/**
 * The note link schemes the person allowed, by package (`noteLinkAllowKey`: scope and extension
 * ID), or none when they were written in a shape OpenWaggle never writes. Each list keeps one entry
 * per scheme.
 */
function resolveSchemesAllowed(raw: unknown) {
  const decoded = safeDecodeUnknown(schemesAllowedSchema, raw)
  const allowed: Settings['extensionOpenUrlSchemesAllowed'] = decoded.success
    ? Object.fromEntries(
        Object.entries(decoded.data)
          .map(([extensionId, schemes]) => [extensionId, [...new Set(schemes)]] as const)
          .filter(([extensionId, schemes]) => extensionId !== '' && schemes.length > 0),
      )
    : {}
  return allowed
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
  readonly [SETTINGS_KEY_EXTENSION_OPEN_URL_SCHEMES_ALLOWED]?: unknown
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
    extensionOpenUrlSchemesAllowed: resolveSchemesAllowed(
      storedSettings[SETTINGS_KEY_EXTENSION_OPEN_URL_SCHEMES_ALLOWED],
    ),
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
    extensionOpenUrlSchemesAllowed:
      partial.extensionOpenUrlSchemesAllowed === undefined
        ? current.extensionOpenUrlSchemesAllowed
        : resolveSchemesAllowed(partial.extensionOpenUrlSchemesAllowed),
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
  appendChangedSetting(
    writes,
    partial.extensionOpenUrlSchemesAllowed !== undefined,
    SETTINGS_KEY_EXTENSION_OPEN_URL_SCHEMES_ALLOWED,
    next.extensionOpenUrlSchemesAllowed,
  )
}
