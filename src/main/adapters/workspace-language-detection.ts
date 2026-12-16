import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { isPlatformError } from 'effect/PlatformError'
import { parse } from 'jsonc-parser'
import { runPlatformEffect } from '../platform/platform-services'
import { osPlatform } from './platform/platform-info'
import {
  type GlobMatchOperationBudget,
  MAX_WORKSPACE_ASSOCIATION_GLOB_CODE_UNITS,
  matchesWorkspaceAssociationGlob,
} from './workspace-association-glob'
import { readBoundedFileRange } from './workspace-file-handle-reader'
import { realPathAsStored } from './filesystem/real-path-as-stored'

interface AssociationCacheEntry {
  /** The settings text the associations were parsed from. */
  readonly source: string
  readonly associations: Readonly<Record<string, string>>
}

const associationCache = new Map<string, AssociationCacheEntry>()
const MAX_ASSOCIATION_BRACE_ALTERNATIVES = 256
const MAX_ASSOCIATION_MATCH_OPERATIONS = 1_000_000
const MAX_ASSOCIATION_SIMPLE_PATTERNS = 256
const MAX_VSCODE_SETTINGS_BYTES = 1024 * 1024

interface AssociationMatchBudget {
  remainingBraceAlternatives: number
  readonly expandedOperations: GlobMatchOperationBudget
  readonly simpleOperations: GlobMatchOperationBudget
  remainingSimplePatterns: number
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function matchesRegularAssociationPattern(
  glob: string,
  candidate: string,
  budget: AssociationMatchBudget,
  expanded: boolean,
) {
  if (!expanded) {
    if (budget.remainingSimplePatterns <= 0) return false
    budget.remainingSimplePatterns -= 1
  }
  const operationBudget = expanded ? budget.expandedOperations : budget.simpleOperations
  return matchesWorkspaceAssociationGlob(glob, candidate, operationBudget)
}

function matchesAssociationPattern(
  glob: string,
  candidate: string,
  budget: AssociationMatchBudget,
  expanded = false,
): boolean {
  if (glob.length > MAX_WORKSPACE_ASSOCIATION_GLOB_CODE_UNITS) return false
  const opening = glob.indexOf('{')
  if (opening < 0) return matchesRegularAssociationPattern(glob, candidate, budget, expanded)
  const closing = glob.indexOf('}', opening + 1)
  if (closing < 0) return matchesRegularAssociationPattern(glob, candidate, budget, expanded)
  const alternatives = glob.slice(opening + 1, closing).split(',')
  if (alternatives.length <= 1 || alternatives.some((alternative) => !alternative)) {
    return matchesRegularAssociationPattern(glob, candidate, budget, expanded)
  }
  const prefix = glob.slice(0, opening)
  const suffix = glob.slice(closing + 1)
  return alternatives.some((alternative) => {
    if (budget.remainingBraceAlternatives <= 0) return false
    budget.remainingBraceAlternatives -= 1
    return matchesAssociationPattern(`${prefix}${alternative}${suffix}`, candidate, budget, true)
  })
}

function matchesAssociation(glob: string, candidate: string, budget: AssociationMatchBudget) {
  return matchesAssociationPattern(glob, candidate, budget)
}

function parsedAssociations(source: string) {
  const settings: unknown = parse(source)
  if (!isRecord(settings) || !isRecord(settings['files.associations'])) return {}
  const associations: Record<string, string> = {}
  for (const [glob, language] of Object.entries(settings['files.associations'])) {
    if (typeof language === 'string' && language.trim()) associations[glob] = language.trim()
  }
  return associations
}

function isWithinProjectRoot(path: Path.Path, projectRoot: string, candidate: string) {
  const relative = path.relative(projectRoot, candidate)
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
}

const NOT_REGULAR_SETTINGS = 'VS Code workspace settings must be a regular non-symlink file.'
const OVERSIZED_SETTINGS = 'VS Code workspace settings are limited to 1 MiB.'

function readSettingsAssociations(projectRoot: string, settingsPath: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const settingsLinkStats = yield* fs.lstat(settingsPath)
    if (settingsLinkStats.type !== 'File') {
      return yield* Effect.fail(new Error(NOT_REGULAR_SETTINGS))
    }
    // Without a link in `.vscode`, the settings file is inside the project by its path. Through a
    // linked `.vscode`, both real paths are compared, in the case the volume stores.
    let openPath = settingsPath
    if ((yield* fs.lstat(path.dirname(settingsPath))).type === 'SymbolicLink') {
      const [canonicalRoot, canonicalSettingsPath] = yield* Effect.all(
        [realPathAsStored(projectRoot), realPathAsStored(settingsPath)],
        { concurrency: 'unbounded' },
      )
      if (!isWithinProjectRoot(path, canonicalRoot, canonicalSettingsPath)) {
        return yield* Effect.fail(
          new Error('VS Code workspace settings must stay inside the project root.'),
        )
      }
      openPath = canonicalSettingsPath
    }
    // Windows has no O_NOFOLLOW, and Effect refuses `noFollow` there; the lstat above stands in.
    const file = yield* fs.open(openPath, { noFollow: osPlatform() !== 'win32' })
    const stats = yield* file.stat
    if (stats.type !== 'File') return yield* Effect.fail(new Error(NOT_REGULAR_SETTINGS))
    if (Number(stats.size) > MAX_VSCODE_SETTINGS_BYTES) {
      return yield* Effect.fail(new Error(OVERSIZED_SETTINGS))
    }
    const bytes = yield* readBoundedFileRange(file, MAX_VSCODE_SETTINGS_BYTES + 1, 0)
    if (bytes.length > MAX_VSCODE_SETTINGS_BYTES) {
      return yield* Effect.fail(new Error(OVERSIZED_SETTINGS))
    }
    const source = new TextDecoder().decode(bytes)
    const cached = associationCache.get(projectRoot)
    if (cached?.source === source) return cached.associations
    const associations = parsedAssociations(source)
    associationCache.set(projectRoot, { source, associations })
    return associations
  }).pipe(Effect.scoped)
}

/**
 * The project's `files.associations`. The settings file is read on every call and parsed again
 * only when its text changed: Effect's file metadata has no change time, so a cache keyed on
 * metadata could miss a rewrite within one millisecond that kept the size.
 */
function vscodeAssociations(projectRoot: string) {
  return Effect.gen(function* () {
    const path = yield* Path.Path
    const settingsPath = path.join(projectRoot, '.vscode', 'settings.json')
    return yield* readSettingsAssociations(projectRoot, settingsPath).pipe(
      Effect.catch((error) => {
        associationCache.delete(projectRoot)
        return isPlatformError(error) && error.reason._tag === 'NotFound'
          ? Effect.succeed<Readonly<Record<string, string>>>({})
          : Effect.fail(error)
      }),
    )
  })
}

/** The language `files.associations` in the project's VS Code settings gives a file, if any. */
export function languageAssociation(projectRoot: string, relativePath: string) {
  return Effect.gen(function* () {
    const normalized = relativePath.replaceAll('\\', '/')
    const basename = normalized.slice(normalized.lastIndexOf('/') + 1)
    const associations = yield* vscodeAssociations(projectRoot)
    const matchBudget = {
      expandedOperations: { remaining: MAX_ASSOCIATION_MATCH_OPERATIONS },
      remainingBraceAlternatives: MAX_ASSOCIATION_BRACE_ALTERNATIVES,
      remainingSimplePatterns: MAX_ASSOCIATION_SIMPLE_PATTERNS,
      simpleOperations: { remaining: MAX_ASSOCIATION_MATCH_OPERATIONS },
    }
    for (const [glob, language] of Object.entries(associations)) {
      const candidate = glob.includes('/') ? normalized : basename
      if (matchesAssociation(glob, candidate, matchBudget)) return language
    }
    return null
  })
}

export function vscodeLanguageAssociation(projectRoot: string, relativePath: string) {
  return runPlatformEffect(languageAssociation(projectRoot, relativePath))
}

export function shebangLanguage(source: string) {
  const [firstLine = ''] = source.split('\n', 1)
  if (!firstLine.startsWith('#!')) return null
  const command = firstLine.toLowerCase()
  if (/\b(?:python|python2|python3)\b/u.test(command)) return 'python'
  if (/\b(?:node|bun|deno)\b/u.test(command)) return 'javascript'
  if (/\b(?:bash|sh|zsh|fish)\b/u.test(command)) return 'shellscript'
  if (/\bruby\b/u.test(command)) return 'ruby'
  if (/\bperl\b/u.test(command)) return 'perl'
  if (/\bphp\b/u.test(command)) return 'php'
  return null
}
