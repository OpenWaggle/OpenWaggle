import { getAgentDir, SettingsManager } from '@earendil-works/pi-coding-agent'
import { decodeUnknownOrThrow, type SchemaType } from '@shared/schema'
import { projectSettingsFileSchema } from '@shared/schemas/validation'
import type { JsonObject } from '@shared/types/json'
import { platformPath } from '../../platform/platform-services'
// Pi reads and writes settings through its storage synchronously (ADR 0083).
import {
  readTextFileIfPresentSync,
  writeFileAtomicallySync,
} from '../pi-sync-hooks/synchronous-files'
import {
  type OpenWagglePiAppSettings,
  withOpenWagglePiAppSettings,
  withStoredPiAppSettings,
} from './openwaggle-pi-settings-app-overlay'
import { isJsonObject, parseJsonObject } from './openwaggle-pi-settings-json-merge'
import {
  withoutExcludedPackageEntries,
  withoutExcludedPackages,
  withoutSyntheticExcludedExtensionPatterns,
  withRestoredExcludedNpmPackageEntries,
} from './openwaggle-pi-settings-package-exclusions'
import { projectPiSettingsOverrides } from './openwaggle-pi-settings-project-overrides'
import { openWaggleProjectPiSettingsView } from './openwaggle-pi-settings-project-view'
import {
  type OpenWaggleResourcePrecedenceOptions,
  PI_CONFIG_DIR,
} from './openwaggle-pi-settings-resources'
import { renameLegacyProviderPiSettings } from './pi-provider-renames'

const JSON_INDENT_SPACES = 2
const OPENWAGGLE_CONFIG_DIR = '.openwaggle'
const SETTINGS_FILE_NAME = 'settings.json'
type ParsedProjectSettingsFile = SchemaType<typeof projectSettingsFileSchema>

type SettingsScope = 'global' | 'project'

interface SettingsStorageLike {
  withLock(scope: SettingsScope, fn: (current: string | undefined) => string | undefined): void
}

interface OpenWagglePiSettingsManagerOptions extends OpenWaggleResourcePrecedenceOptions {
  readonly compactionThresholdPercent?: number
  readonly excludedGlobalPackageSources?: readonly string[]
  readonly excludedProjectPackageSources?: readonly string[]
  readonly runtimeExcludedNpmPackageNames?: readonly string[]
  /** OpenWaggle settings with a Pi equivalent, reported to Pi in the global layer. */
  readonly appSettings?: OpenWagglePiAppSettings
}

function getOpenWaggleProjectSettingsPath(projectPath: string) {
  return platformPath().join(projectPath, OPENWAGGLE_CONFIG_DIR, SETTINGS_FILE_NAME)
}

function getPiProjectSettingsPath(projectPath: string) {
  return platformPath().join(projectPath, PI_CONFIG_DIR, SETTINGS_FILE_NAME)
}

function getPiGlobalSettingsPath() {
  return platformPath().join(getAgentDir(), SETTINGS_FILE_NAME)
}

function removeExcludedPackagesFromPiSettingsFile(
  filePath: string,
  excludedSources: readonly string[] | undefined,
) {
  const current = readTextFileIfPresentSync(filePath)
  const next = withoutExcludedPackageEntries(current, excludedSources)
  if (current !== undefined && next !== undefined && next !== current) {
    writeFileAtomicallySync(filePath, next)
  }
}

function parseOpenWaggleSettings(content: string | undefined) {
  if (!content || content.trim().length === 0) {
    return {}
  }
  const parsed: unknown = JSON.parse(content)
  return decodeUnknownOrThrow(projectSettingsFileSchema, parsed) satisfies ParsedProjectSettingsFile
}

function serializeJsonObject(value: JsonObject) {
  return `${JSON.stringify(value, null, JSON_INDENT_SPACES)}\n`
}

/** Pi settings content as Pi reads it, with providers Pi renamed under their new ids. */
function withRenamedLegacyProviders(content: string | undefined) {
  if (content === undefined || content.trim().length === 0) return content
  const settings = parseJsonObject(content)
  const renamed = renameLegacyProviderPiSettings(settings)
  return renamed === settings ? content : serializeJsonObject(renamed)
}

function serializeOpenWaggleSettings(value: ParsedProjectSettingsFile) {
  return `${JSON.stringify(value, null, JSON_INDENT_SPACES)}\n`
}

function removeExcludedPackagesFromOpenWaggleProjectSettings(
  projectPath: string,
  excludedSources: readonly string[] | undefined,
) {
  const settingsPath = getOpenWaggleProjectSettingsPath(projectPath)
  const raw = readTextFileIfPresentSync(settingsPath)
  if (raw === undefined) return
  const current = parseOpenWaggleSettings(raw)
  if (!isJsonObject(current.pi)) return
  const currentPi = serializeJsonObject(current.pi)
  const nextPi = withoutExcludedPackageEntries(currentPi, excludedSources)
  if (!nextPi || nextPi === currentPi) return
  const next = decodeUnknownOrThrow(projectSettingsFileSchema, {
    ...current,
    pi: parseJsonObject(nextPi),
  })
  writeFileAtomicallySync(settingsPath, serializeOpenWaggleSettings(next))
}

function readProjectPiSettings(projectPath: string, options: OpenWagglePiSettingsManagerOptions) {
  const piProjectSettings = parseJsonObject(
    readTextFileIfPresentSync(getPiProjectSettingsPath(projectPath)),
  )
  const openWaggleSettings = parseOpenWaggleSettings(
    readTextFileIfPresentSync(getOpenWaggleProjectSettingsPath(projectPath)),
  )
  const openWagglePiSettings = openWaggleSettings.pi
  return openWaggleProjectPiSettingsView(
    projectPath,
    piProjectSettings,
    isJsonObject(openWagglePiSettings) ? openWagglePiSettings : undefined,
    options,
  )
}

function writeProjectPiSettings(
  projectPath: string,
  nextPiSettings: string,
  options: OpenWagglePiSettingsManagerOptions,
) {
  const nextPi = projectPiSettingsOverrides({
    projectPath,
    piProjectSettingsContent: readTextFileIfPresentSync(getPiProjectSettingsPath(projectPath)),
    nextPiSettings: parseJsonObject(nextPiSettings),
    options,
  })
  const settingsPath = getOpenWaggleProjectSettingsPath(projectPath)
  const currentOpenWaggleSettings = parseOpenWaggleSettings(readTextFileIfPresentSync(settingsPath))
  const nextOpenWaggleSettings = decodeUnknownOrThrow(projectSettingsFileSchema, {
    ...currentOpenWaggleSettings,
    pi: nextPi,
  })
  writeFileAtomicallySync(settingsPath, serializeOpenWaggleSettings(nextOpenWaggleSettings))
}

function createOpenWagglePiSettingsStorage(
  projectPath: string,
  options: OpenWagglePiSettingsManagerOptions = {},
) {
  removeExcludedPackagesFromPiSettingsFile(
    getPiProjectSettingsPath(projectPath),
    options.excludedProjectPackageSources,
  )
  removeExcludedPackagesFromOpenWaggleProjectSettings(
    projectPath,
    options.excludedProjectPackageSources,
  )
  return {
    withLock(scope, fn) {
      if (scope === 'global') {
        withGlobalPiSettingsLock(options, fn)
        return
      }

      const current = serializeJsonObject(readProjectPiSettings(projectPath, options))
      const visibleCurrent = withoutExcludedPackages(
        current,
        options.excludedProjectPackageSources,
        options.runtimeExcludedNpmPackageNames,
      )
      const nextWithoutSyntheticPatterns = withoutSyntheticExcludedExtensionPatterns(
        current,
        fn(visibleCurrent),
        options.excludedProjectPackageSources,
      )
      const nextWithRestoredRuntimePackages = withRestoredExcludedNpmPackageEntries(
        current,
        nextWithoutSyntheticPatterns,
        options.runtimeExcludedNpmPackageNames,
      )
      const next = withoutExcludedPackageEntries(
        nextWithRestoredRuntimePackages,
        options.excludedProjectPackageSources,
      )
      if (next !== undefined) {
        writeProjectPiSettings(projectPath, next, options)
      }
    },
  } satisfies SettingsStorageLike
}

function withGlobalPiSettingsLock(
  options: OpenWagglePiSettingsManagerOptions,
  fn: (current: string | undefined) => string | undefined,
) {
  const globalSettingsPath = getPiGlobalSettingsPath()
  const current = readTextFileIfPresentSync(globalSettingsPath)
  const visibleCurrent = withoutExcludedPackages(
    current,
    options.excludedGlobalPackageSources,
    options.runtimeExcludedNpmPackageNames,
  )
  const app = options.appSettings
  const renamed = withRenamedLegacyProviders(visibleCurrent)
  const written = fn(app ? withOpenWagglePiAppSettings(renamed, app) : renamed)
  const nextWithoutSyntheticPatterns = withoutSyntheticExcludedExtensionPatterns(
    current,
    app ? withStoredPiAppSettings(current, written, app) : written,
    options.excludedGlobalPackageSources,
  )
  const nextWithRestoredRuntimePackages = withRestoredExcludedNpmPackageEntries(
    current,
    nextWithoutSyntheticPatterns,
    options.runtimeExcludedNpmPackageNames,
  )
  const next = withoutExcludedPackageEntries(
    nextWithRestoredRuntimePackages,
    options.excludedGlobalPackageSources,
  )
  if (next !== undefined) {
    writeFileAtomicallySync(globalSettingsPath, next)
  }
}

function createOpenWaggleGlobalPiSettingsStorage(options: OpenWagglePiSettingsManagerOptions = {}) {
  removeExcludedPackagesFromPiSettingsFile(
    getPiGlobalSettingsPath(),
    options.excludedGlobalPackageSources,
  )
  return {
    withLock(scope, fn) {
      if (scope === 'global') {
        withGlobalPiSettingsLock(options, fn)
        return
      }
      fn(undefined)
    },
  } satisfies SettingsStorageLike
}

export function createOpenWagglePiSettingsManager(
  projectPath: string,
  options: OpenWagglePiSettingsManagerOptions = {},
) {
  return SettingsManager.fromStorage(createOpenWagglePiSettingsStorage(projectPath, options))
}

export function createOpenWaggleGlobalPiSettingsManager(
  options: OpenWagglePiSettingsManagerOptions = {},
) {
  return SettingsManager.fromStorage(createOpenWaggleGlobalPiSettingsStorage(options))
}
