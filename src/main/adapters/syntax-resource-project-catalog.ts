import type { SyntaxResourceCatalog, SyntaxResourceScope } from '@shared/types/syntax-resources'
import { utf8ByteLength } from '@shared/utils/utf8-byte-length'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { runPlatformEffect } from '../platform/platform-services'
import { readDirectoryEntriesUpTo } from './protected-files/bounded-directory'
import {
  createSyntaxReadBudget,
  emptySyntaxCatalog,
  type SyntaxReadBudget,
} from './syntax-resource-import-utils'
import { SyntaxSourceValidationError } from './syntax-source-errors'

const PROJECT_RESOURCE_FILE_LIMIT = 20
const PROJECT_RESOURCE_PARSE_CONCURRENCY = 4
export const PROJECT_CATALOG_MAX_BYTES = 8 * 1024 * 1024
const PROJECT_CATALOG_MAX_INPUT_ENTRIES = 1_000
const PROJECT_CATALOG_MAX_INPUT_DEPTH = 64
const PROJECT_CATALOG_MAX_RESOURCES = 200

export type SyntaxSourceParser = (
  filePath: string,
  scope: SyntaxResourceScope,
  readBudget?: SyntaxReadBudget,
) => Promise<SyntaxResourceCatalog>

interface ProjectResourceInputBudget {
  remainingBytes: number
  remainingEntries: number
}

function asError(cause: unknown) {
  return cause instanceof Error ? cause : new Error(String(cause))
}

function inputLimitExceeded(limit: 'entry' | 'depth' | 'byte') {
  return Effect.fail(
    new Error(`Project syntax resource inputs exceed the aggregate ${limit} limit.`),
  )
}

/**
 * Charges `resourcePath` and everything below it to `budget`, one entry each and the bytes of
 * each regular file. A symbolic link is charged and never followed. `resourcePath` is resolved
 * once; below it each folder is lstat'ed as no link and listed at its own path, which is real
 * because its parent's is, so the walk never leaves the input's folder.
 */
function chargeProjectResourceInput(
  resourcePath: string,
  budget: ProjectResourceInputBudget,
  depth = 0,
): Effect.Effect<void, Error, FileSystem.FileSystem | Path.Path> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    if (depth > PROJECT_CATALOG_MAX_INPUT_DEPTH) return yield* inputLimitExceeded('depth')
    if (budget.remainingEntries <= 0) return yield* inputLimitExceeded('entry')
    budget.remainingEntries -= 1
    const stats = yield* fs.lstat(resourcePath)
    if (stats.type === 'File') {
      const size = Number(stats.size)
      if (size > budget.remainingBytes) return yield* inputLimitExceeded('byte')
      budget.remainingBytes -= size
      return
    }
    if (stats.type !== 'Directory') return
    const directory = depth === 0 ? yield* fs.realPath(resourcePath) : resourcePath
    // A bounded read: a folder with more entries than the budget has left fails without being
    // listed whole.
    const listing = yield* Effect.tryPromise({
      try: () => readDirectoryEntriesUpTo(directory, budget.remainingEntries),
      catch: asError,
    })
    if (listing.truncated) return yield* inputLimitExceeded('entry')
    for (const entry of listing.entries) {
      yield* chargeProjectResourceInput(path.join(directory, entry.name), budget, depth + 1)
    }
  })
}

/**
 * Fails when the inputs, with everything inside an unpacked extension, exceed the catalog's
 * entries, depth or bytes, before any is parsed. Inputs are charged in order, and the first one
 * over a limit stops the walk before the next is read.
 */
function assertProjectResourceInputCapacity(resourcePaths: readonly string[]) {
  const budget: ProjectResourceInputBudget = {
    remainingBytes: PROJECT_CATALOG_MAX_BYTES,
    remainingEntries: PROJECT_CATALOG_MAX_INPUT_ENTRIES,
  }
  return Effect.forEach(
    resourcePaths,
    (resourcePath) => chargeProjectResourceInput(resourcePath, budget),
    { discard: true },
  )
}

/**
 * The entries of `<projectRoot>/.openwaggle/<kind>`, none when it or `.openwaggle` is a symbolic
 * link or missing. With `projectRoot` real, an lstat of those two folders answers what comparing
 * the root's realPath with its path did, without lstat'ing every folder above the project.
 */
function readProjectResourceRoot(projectRoot: string, kind: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const settingsFolder = path.join(projectRoot, '.openwaggle')
    const root = path.join(settingsFolder, kind)
    for (const folder of [settingsFolder, root]) {
      if ((yield* fs.lstat(folder)).type === 'SymbolicLink') return []
    }
    return (yield* fs.readDirectoryEntries(root))
      .filter((entry) => entry.type !== 'SymbolicLink')
      .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
  }).pipe(
    Effect.catch((error) =>
      error.reason._tag === 'NotFound'
        ? Effect.succeed<readonly FileSystem.DirectoryEntry[]>([])
        : Effect.fail(error),
    ),
  )
}

async function parseProjectResources(
  resourcePaths: readonly string[],
  parseSource: SyntaxSourceParser,
  readBudget: SyntaxReadBudget,
) {
  const parsedByIndex = new Map<number, SyntaxResourceCatalog>()
  let catalogBytes = 0
  let resourceCount = 0
  let stopped = false
  async function parseChain(index: number): Promise<void> {
    if (stopped) return
    const resourcePath = resourcePaths[index]
    if (!resourcePath) return
    let parsed: SyntaxResourceCatalog
    try {
      parsed = await parseSource(resourcePath, 'project', readBudget)
    } catch (error) {
      if (!(error instanceof SyntaxSourceValidationError)) {
        stopped = true
        throw error
      }
      // One malformed project resource does not hide the remaining catalog.
      await parseChain(index + PROJECT_RESOURCE_PARSE_CONCURRENCY)
      return
    }
    if (stopped) return
    const nextResourceCount =
      parsed.themes.length + parsed.languages.length + parsed.appearances.length
    const nextBytes = utf8ByteLength(JSON.stringify(parsed))
    if (
      resourceCount + nextResourceCount > PROJECT_CATALOG_MAX_RESOURCES ||
      catalogBytes + nextBytes > PROJECT_CATALOG_MAX_BYTES
    ) {
      stopped = true
      throw new Error('Project syntax resources exceed the aggregate catalog limit.')
    }
    resourceCount += nextResourceCount
    catalogBytes += nextBytes
    parsedByIndex.set(index, parsed)
    await parseChain(index + PROJECT_RESOURCE_PARSE_CONCURRENCY)
  }
  await Promise.all(
    Array.from(
      { length: Math.min(PROJECT_RESOURCE_PARSE_CONCURRENCY, resourcePaths.length) },
      (_, index) => parseChain(index),
    ),
  )
  return [...parsedByIndex.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, parsed]) => parsed)
}

export async function readProjectSyntaxCatalog(
  projectPath: string,
  parseSource: SyntaxSourceParser,
) {
  const catalog = emptySyntaxCatalog()
  const resourcePaths = await runPlatformEffect(projectResourcePaths(projectPath))
  const readBudget = createSyntaxReadBudget(
    PROJECT_CATALOG_MAX_BYTES,
    'Project syntax resource reads exceed the aggregate byte limit.',
  )
  for (const parsed of await parseProjectResources(resourcePaths, parseSource, readBudget)) {
    catalog.themes.push(...parsed.themes)
    catalog.languages.push(...parsed.languages)
    catalog.appearances.push(...parsed.appearances)
  }
  return catalog
}

/** The project's syntax resource inputs, once their entries and bytes fit the catalog budget. */
function projectResourcePaths(projectPath: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    // Only joined and lstat'ed, never compared, so its letter case does not matter. A Session folder
    // that is gone fails with the system's error, whose code `whenFolderMissing` reads to answer
    // no project resources.
    const projectRoot = yield* fs.realPath(projectPath)
    const kinds = ['themes', 'languages', 'syntax']
    const entriesByRoot = yield* Effect.forEach(
      kinds,
      (kind) => readProjectResourceRoot(projectRoot, kind),
      { concurrency: 'unbounded' },
    )
    const resourcePaths = entriesByRoot.flatMap((entries, rootIndex) =>
      entries.map((entry) =>
        path.join(projectRoot, '.openwaggle', kinds[rootIndex] ?? '', entry.name),
      ),
    )
    if (resourcePaths.length > PROJECT_RESOURCE_FILE_LIMIT) {
      return yield* Effect.fail(
        new Error('The project syntax resource library exceeds its supported limit.'),
      )
    }
    yield* assertProjectResourceInputCapacity(resourcePaths)
    return resourcePaths
  })
}

interface IdentifiedResource {
  readonly id: string
}

/** A catalog's three lists, each resource known by its `id`. */
interface IdentifiedCatalog<
  Theme extends IdentifiedResource,
  Language extends IdentifiedResource,
  Appearance extends IdentifiedResource,
> {
  readonly themes: readonly Theme[]
  readonly languages: readonly Language[]
  readonly appearances: readonly Appearance[]
}

/**
 * The global catalog with the project's on top: a project theme or appearance replaces the global
 * one of the same id, while a global language keeps its id. The project catalog may come from the
 * Session Host, which reads the project where it lives (ADR 0079).
 */
export function mergeSyntaxResourceCatalogs<
  Theme extends IdentifiedResource,
  Language extends IdentifiedResource,
  Appearance extends IdentifiedResource,
  ProjectTheme extends IdentifiedResource,
  ProjectLanguage extends IdentifiedResource,
  ProjectAppearance extends IdentifiedResource,
>(
  global: IdentifiedCatalog<Theme, Language, Appearance>,
  project: IdentifiedCatalog<ProjectTheme, ProjectLanguage, ProjectAppearance>,
) {
  const themes = new Map<string, Theme | ProjectTheme>(
    global.themes.map((resource) => [resource.id, resource]),
  )
  const languages = new Map<string, Language | ProjectLanguage>(
    global.languages.map((resource) => [resource.id, resource]),
  )
  const appearances = new Map<string, Appearance | ProjectAppearance>(
    global.appearances.map((resource) => [resource.id, resource]),
  )
  for (const resource of project.themes) themes.set(resource.id, resource)
  for (const resource of project.languages) {
    if (!languages.has(resource.id)) languages.set(resource.id, resource)
  }
  for (const resource of project.appearances) appearances.set(resource.id, resource)
  return {
    themes: [...themes.values()],
    languages: [...languages.values()],
    appearances: [...appearances.values()],
  }
}
