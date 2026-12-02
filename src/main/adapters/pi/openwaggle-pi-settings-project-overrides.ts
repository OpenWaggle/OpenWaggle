import { SettingsManager } from '@earendil-works/pi-coding-agent'
import { decodeUnknownOrThrow } from '@shared/schema'
import { jsonObjectSchema } from '@shared/schemas/validation'
import type { JsonObject } from '@shared/types/json'
import { isJsonObject, jsonObjectOverrides } from './openwaggle-pi-settings-json-merge'
import { withoutExcludedPackageEntries } from './openwaggle-pi-settings-package-exclusions'
import { withoutImplicitOpenWaggleResourcePrecedence } from './openwaggle-pi-settings-resource-removal'
import type { OpenWaggleResourcePrecedenceOptions } from './openwaggle-pi-settings-resources'
import { renameLegacyProviderPiSettings } from './pi-provider-renames'
import { piSettingsFields } from './pi-settings-fields'

interface ProjectPiSettingsOverridesInput {
  readonly projectPath: string
  /** Raw content of the project's .pi/settings.json. */
  readonly piProjectSettingsContent: string | undefined
  /** The whole merged project view Pi writes back. */
  readonly nextPiSettings: JsonObject
  readonly options: OpenWaggleResourcePrecedenceOptions & {
    readonly excludedProjectPackageSources?: readonly string[]
  }
}

function withoutOpenWaggleCompactionThreshold(settings: JsonObject) {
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

/** Project settings content with Pi's legacy-key migrations applied, as Pi loads it. */
function migratedPiProjectSettings(content: string | undefined) {
  const loaded = SettingsManager.fromStorage({
    withLock(scope, fn) {
      fn(scope === 'project' ? content : undefined)
    },
  }).getProjectSettings()
  return decodeUnknownOrThrow(jsonObjectSchema, loaded) satisfies JsonObject
}

/**
 * What to store in the `pi` object of .openwaggle/settings.json for a project-scope Pi write: only
 * what differs from .pi/settings.json, read and stripped the way the written view was. A copy of
 * its lists would replace them and hide what is added to that file later.
 */
export function projectPiSettingsOverrides(input: ProjectPiSettingsOverridesInput) {
  const { projectPath, options } = input
  const withoutOpenWaggleAdditions = (settings: JsonObject) =>
    withoutOpenWaggleCompactionThreshold(
      withoutImplicitOpenWaggleResourcePrecedence(projectPath, settings, options),
    )
  const piProjectSettings = withoutOpenWaggleAdditions(
    renameLegacyProviderPiSettings(
      migratedPiProjectSettings(
        withoutExcludedPackageEntries(
          input.piProjectSettingsContent,
          options.excludedProjectPackageSources,
        ),
      ),
    ),
  )
  return jsonObjectOverrides(piProjectSettings, withoutOpenWaggleAdditions(input.nextPiSettings))
}
