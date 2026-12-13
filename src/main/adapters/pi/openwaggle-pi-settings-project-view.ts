import { SettingsManager } from '@earendil-works/pi-coding-agent'
import { decodeUnknownOrThrow } from '@shared/schema'
import { jsonObjectSchema } from '@shared/schemas/validation'
import type { JsonObject } from '@shared/types/json'
import { COMPACTION_MAX_THRESHOLD_TOKENS } from '@shared/types/settings'
import { isJsonObject, mergeJsonObjects } from './openwaggle-pi-settings-json-merge'
import {
  type OpenWaggleResourcePrecedenceOptions,
  withOpenWaggleResourcePrecedence,
} from './openwaggle-pi-settings-resources'
import { renameLegacyProviderPiSettings } from './pi-provider-renames'
import { piSettingsFields } from './pi-settings-fields'

export interface OpenWaggleProjectPiSettingsViewOptions extends OpenWaggleResourcePrecedenceOptions {
  readonly compactionThresholdPercent?: number
}

/**
 * Project settings with Pi's legacy-key migrations applied, as Pi loads a settings file (for
 * example the object form of `skills`). `migrateSettings` is private, so this goes through a
 * `SettingsManager.fromStorage` stub.
 */
function migratedPiProjectSettings(settings: JsonObject) {
  const content = JSON.stringify(settings)
  const loaded = SettingsManager.fromStorage({
    withLock(scope, fn) {
      fn(scope === 'project' ? content : undefined)
    },
  }).getProjectSettings()
  return decodeUnknownOrThrow(jsonObjectSchema, loaded) satisfies JsonObject
}

function withOpenWaggleCompactionThreshold(
  settings: JsonObject,
  thresholdPercent: number | undefined,
) {
  if (thresholdPercent === undefined) return settings
  const current = piSettingsFields(settings).compaction
  const compaction = current !== undefined && isJsonObject(current) ? current : {}
  return {
    ...settings,
    compaction: {
      ...compaction,
      thresholdPercent,
      maxThresholdTokens: COMPACTION_MAX_THRESHOLD_TOKENS,
    },
  } satisfies JsonObject
}

export function withoutOpenWaggleCompactionThreshold(settings: JsonObject) {
  const current = piSettingsFields(settings).compaction
  if (current === undefined || !isJsonObject(current)) return settings
  const { compaction: _currentCompaction, ...otherSettings } = settings
  const {
    thresholdPercent: _thresholdPercent,
    maxThresholdTokens: _maxThresholdTokens,
    ...compaction
  } = current
  return {
    ...otherSettings,
    ...(Object.keys(compaction).length > 0 ? { compaction } : {}),
  } satisfies JsonObject
}

/**
 * The project view OpenWaggle hands Pi: each layer migrated the way Pi loads a settings file, the
 * `.openwaggle/settings.json` `pi` object merged over `.pi/settings.json`, providers renamed, then
 * OpenWaggle's resource roots and compaction threshold added. Migration runs before the resource
 * precedence, which drops a `skills` value that is not a list. The diff base for project writes is
 * this view of `.pi/settings.json` alone, so both sides of the diff take the same steps.
 */
export function openWaggleProjectPiSettingsView(
  projectPath: string,
  piProjectSettings: JsonObject,
  openWagglePiSettings: JsonObject | undefined,
  options: OpenWaggleProjectPiSettingsViewOptions,
) {
  const migrated = migratedPiProjectSettings(piProjectSettings)
  const merged = openWagglePiSettings
    ? mergeJsonObjects(migrated, migratedPiProjectSettings(openWagglePiSettings))
    : migrated
  return withOpenWaggleCompactionThreshold(
    withOpenWaggleResourcePrecedence(projectPath, renameLegacyProviderPiSettings(merged), options),
    options.compactionThresholdPercent,
  )
}
