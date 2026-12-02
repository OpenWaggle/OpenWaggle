import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { getAgentDir, SettingsManager } from '@earendil-works/pi-coding-agent'
import { decodeUnknownOrThrow, type SchemaType } from '@shared/schema'
import { jsonObjectSchema, projectSettingsFileSchema } from '@shared/schemas/validation'
import type { JsonObject } from '@shared/types/json'
import { COMPACTION_MAX_THRESHOLD_TOKENS } from '@shared/types/settings'
import {
  type OpenWagglePiAppSettings,
  withOpenWagglePiAppSettings,
  withStoredPiAppSettings,
} from './openwaggle-pi-settings-app-overlay'
import {
  isJsonObject,
  jsonObjectOverrides,
  mergeJsonObjects,
} from './openwaggle-pi-settings-json-merge'
import {
  withoutExcludedPackageEntries,
  withoutExcludedPackages,
  withoutSyntheticExcludedExtensionPatterns,
  withRestoredExcludedNpmPackageEntries,
} from './openwaggle-pi-settings-package-exclusions'
import { withoutImplicitOpenWaggleResourcePrecedence } from './openwaggle-pi-settings-resource-removal'
import {
  type OpenWaggleResourcePrecedenceOptions,
  PI_CONFIG_DIR,
  withOpenWaggleResourcePrecedence,
} from './openwaggle-pi-settings-resources'
import { renameLegacyProviderPiSettings } from './pi-provider-renames'
import { piSettingsFields } from './pi-settings-fields'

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
  return join(projectPath, OPENWAGGLE_CONFIG_DIR, SETTINGS_FILE_NAME)
}

function getPiProjectSettingsPath(projectPath: string) {
  return join(projectPath, PI_CONFIG_DIR, SETTINGS_FILE_NAME)
}

function getPiGlobalSettingsPath() {
  return join(getAgentDir(), SETTINGS_FILE_NAME)
}

function readFileIfPresent(filePath: string) {
  return existsSync(filePath) ? readFileSync(filePath, 'utf-8') : undefined
}

function writeJsonFile(filePath: string, content: string) {
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, content, 'utf-8')
}

function removeExcludedPackagesFromPiSettingsFile(
  filePath: string,
  excludedSources: readonly string[] | undefined,
) {
  const current = readFileIfPresent(filePath)
  const next = withoutExcludedPackageEntries(current, excludedSources)
  if (current !== undefined && next !== undefined && next !== current) writeJsonFile(filePath, next)
}

function parseJsonObject(content: string | undefined) {
  if (!content || content.trim().length === 0) {
    return {}
  }
  const parsed: unknown = JSON.parse(content)
  return decodeUnknownOrThrow(jsonObjectSchema, parsed) satisfies JsonObject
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

function removeExcludedPackagesFromOpenWaggleProjectSettings(
  projectPath: string,
  excludedSources: readonly string[] | undefined,
) {
  const settingsPath = getOpenWaggleProjectSettingsPath(projectPath)
  const raw = readFileIfPresent(settingsPath)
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
  writeJsonFile(settingsPath, serializeOpenWaggleSettings(next))
}

function readProjectPiSettings(projectPath: string, options: OpenWagglePiSettingsManagerOptions) {
  const piProjectSettings = parseJsonObject(
    readFileIfPresent(getPiProjectSettingsPath(projectPath)),
  )
  const openWaggleSettings = parseOpenWaggleSettings(
    readFileIfPresent(getOpenWaggleProjectSettingsPath(projectPath)),
  )
  const openWagglePiSettings = openWaggleSettings.pi
  const mergedSettings = isJsonObject(openWagglePiSettings)
    ? mergeJsonObjects(piProjectSettings, openWagglePiSettings)
    : piProjectSettings
  return withOpenWaggleCompactionThreshold(
    withOpenWaggleResourcePrecedence(
      projectPath,
      renameLegacyProviderPiSettings(mergedSettings),
      options,
    ),
    options.compactionThresholdPercent,
  )
}

function writeProjectPiSettings(
  projectPath: string,
  nextPiSettings: string,
  options: OpenWagglePiSettingsManagerOptions,
) {
  const withoutOpenWaggleAdditions = (settings: JsonObject) =>
    withoutOpenWaggleCompactionThreshold(
      withoutImplicitOpenWaggleResourcePrecedence(projectPath, settings, options),
    )
  // Pi hands back the whole merged project view. Store only what differs from .pi/settings.json,
  // compared the same way the view was stripped: a copy of its lists would replace them and hide
  // what is added to that file later.
  const piProjectSettings = withoutOpenWaggleAdditions(
    renameLegacyProviderPiSettings(
      parseJsonObject(readFileIfPresent(getPiProjectSettingsPath(projectPath))),
    ),
  )
  const nextPi = jsonObjectOverrides(
    piProjectSettings,
    withoutOpenWaggleAdditions(parseJsonObject(nextPiSettings)),
  )
  const settingsPath = getOpenWaggleProjectSettingsPath(projectPath)
  const currentOpenWaggleSettings = parseOpenWaggleSettings(readFileIfPresent(settingsPath))
  const nextOpenWaggleSettings = decodeUnknownOrThrow(projectSettingsFileSchema, {
    ...currentOpenWaggleSettings,
    pi: nextPi,
  })
  writeJsonFile(settingsPath, serializeOpenWaggleSettings(nextOpenWaggleSettings))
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
  const current = readFileIfPresent(globalSettingsPath)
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
    writeJsonFile(globalSettingsPath, next)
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
