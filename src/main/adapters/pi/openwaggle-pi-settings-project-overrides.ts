import type { JsonObject } from '@shared/types/json'
import { jsonObjectOverrides, parseJsonObject } from './openwaggle-pi-settings-json-merge'
import { withoutExcludedPackageEntries } from './openwaggle-pi-settings-package-exclusions'
import {
  type OpenWaggleProjectPiSettingsViewOptions,
  openWaggleProjectPiSettingsView,
  withoutOpenWaggleCompactionThreshold,
} from './openwaggle-pi-settings-project-view'
import { withoutImplicitOpenWaggleResourcePrecedence } from './openwaggle-pi-settings-resource-removal'

interface ProjectPiSettingsOverridesInput {
  readonly projectPath: string
  /** Raw content of the project's .pi/settings.json. */
  readonly piProjectSettingsContent: string | undefined
  /** The whole merged project view Pi writes back. */
  readonly nextPiSettings: JsonObject
  readonly options: OpenWaggleProjectPiSettingsViewOptions & {
    readonly excludedProjectPackageSources?: readonly string[]
  }
}

/**
 * What to store in the `pi` object of .openwaggle/settings.json for a project-scope Pi write: only
 * what differs from .pi/settings.json, read through the same view as the one Pi wrote and stripped
 * the same way. A copy of its lists would replace them and hide what is added to that file later.
 */
export function projectPiSettingsOverrides(input: ProjectPiSettingsOverridesInput) {
  const { projectPath, options } = input
  const withoutOpenWaggleAdditions = (settings: JsonObject) =>
    withoutOpenWaggleCompactionThreshold(
      withoutImplicitOpenWaggleResourcePrecedence(projectPath, settings, options),
    )
  const piProjectSettings = parseJsonObject(
    withoutExcludedPackageEntries(
      input.piProjectSettingsContent,
      options.excludedProjectPackageSources,
    ),
  )
  const base = openWaggleProjectPiSettingsView(projectPath, piProjectSettings, undefined, options)
  return jsonObjectOverrides(
    withoutOpenWaggleAdditions(base),
    withoutOpenWaggleAdditions(input.nextPiSettings),
  )
}
