/**
 * One measurement of the workspace file and syntax resource hot paths, run by
 * `scripts/perf/workspace-files.ts` under Node from a bundle of one source tree (this branch or a
 * base copied next to it). Prints one JSON line of timings in milliseconds.
 *
 *   node entry.mjs <fixture-root> <scratch-dir>
 */
import '../../../src/main/install-node-platform-services'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import * as Effect from 'effect/Effect'
import type { WorkspaceFilesChangedEvent } from '../../../src/shared/types/workspace-files'
import { FilesystemWorkspaceFileLive } from '../../../src/main/adapters/filesystem-workspace-file-service'
import {
  applySyntaxThemePreview,
  listInstalledSyntaxThemes,
  parseSyntaxThemeSource,
} from '../../../src/main/adapters/syntax-theme-import'
import { invalidateWorkspaceFileIndex } from '../../../src/main/adapters/workspace-file-index'
import { setWorkspaceWatcherPlatformForTests } from '../../../src/main/adapters/workspace-file-watcher'
import { WorkspaceFileService } from '../../../src/main/ports/workspace-file-service'

const SEARCH_RUNS = 20
const SEARCH_LIMIT = 100
const READ_FILES = 2_000
const PAGE_BYTES = 64 * 1024
const WATCH_WRITES = 1_000
const WATCH_TIMEOUT_MS = 30_000
const WATCH_QUIET_MS = 1_000
const SYNTAX_IMPORT_RUNS = 20
const SYNTAX_CATALOG_RUNS = 50
const FILES_PER_DIRECTORY = 100
const ROUNDING = 100
/** argv: the runtime, this script, then the arguments. */
const FIRST_ARGUMENT = 2

const [fixtureRoot = '', scratch = ''] = process.argv.slice(FIRST_ARGUMENT)
if (!fixtureRoot || !scratch) throw new Error('usage: entry.mjs <fixture-root> <scratch-dir>')

const workspace = Effect.runSync(
  Effect.provide(
    Effect.gen(function* () {
      return yield* WorkspaceFileService
    }),
    FilesystemWorkspaceFileLive,
  ),
)

function run<A, E>(effect: Effect.Effect<A, E>) {
  return Effect.runPromise(effect)
}

function fixtureFile(index: number) {
  const directory = Math.floor(index / FILES_PER_DIRECTORY)
  return `src/d${String(directory)}/file${String(index)}.ts`
}

async function timed(body: () => Promise<unknown>) {
  const start = performance.now()
  await body()
  return performance.now() - start
}

async function searchMetrics() {
  invalidateWorkspaceFileIndex(fixtureRoot)
  const coldIndexMs = await timed(() =>
    run(workspace.searchFiles({ projectPath: fixtureRoot, query: 'file1', limit: SEARCH_LIMIT })),
  )
  const warmSearchMs =
    (await timed(async () => {
      for (let index = 0; index < SEARCH_RUNS; index += 1) {
        await run(
          workspace.searchFiles({
            projectPath: fixtureRoot,
            query: `file${String(index)}`,
            limit: SEARCH_LIMIT,
          }),
        )
      }
    })) / SEARCH_RUNS
  // No file holds the query, so the search reads every indexed file.
  const contentSearchMs = await timed(() =>
    run(
      workspace.searchContent({
        projectPath: fixtureRoot,
        query: 'no-such-text-in-the-fixture',
        limit: SEARCH_LIMIT,
      }),
    ),
  )
  return { coldIndexMs, warmSearchMs, contentSearchMs }
}

async function readMetrics() {
  const readFilesMs = await timed(async () => {
    for (let index = 0; index < READ_FILES; index += 1) {
      await run(workspace.readFile({ projectPath: fixtureRoot, path: fixtureFile(index) }))
    }
  })
  const readPagesMs = await timed(async () => {
    for (let index = 0; index < READ_FILES; index += 1) {
      await run(
        workspace.readPage({
          projectPath: fixtureRoot,
          path: fixtureFile(index),
          offset: 0,
          limit: PAGE_BYTES,
        }),
      )
    }
  })
  return { readFilesMs, readPagesMs }
}

async function watchMetrics(platform: NodeJS.Platform, label: string) {
  setWorkspaceWatcherPlatformForTests(platform)
  const writesRoot = path.join(fixtureRoot, `watch-${label}`)
  await rm(writesRoot, { recursive: true, force: true })
  await mkdir(writesRoot, { recursive: true })
  let resolveSeen: (() => void) | undefined
  const seen = new Promise<void>((resolve) => {
    resolveSeen = resolve
  })
  const changed = new Set<string>()
  let lastDelivery = 0
  let quietTimer: NodeJS.Timeout | undefined
  // A watcher can lose an event under load (FSEvents coalesces): the last delivery then ends the
  // measurement once nothing more arrives for WATCH_QUIET_MS.
  const deliver = (event: WorkspaceFilesChangedEvent) => {
    lastDelivery = performance.now()
    if (event.overflow) changed.add('*')
    for (const changedPath of event.paths) {
      if (changedPath.startsWith(`watch-${label}/`)) changed.add(changedPath)
    }
    clearTimeout(quietTimer)
    if (changed.has('*') || changed.size >= WATCH_WRITES) resolveSeen?.()
    else quietTimer = setTimeout(() => resolveSeen?.(), WATCH_QUIET_MS)
  }
  const subscriber = { id: `bench-${label}`, deliver, isClosed: () => false }
  const watchStartMs = await timed(() =>
    run(workspace.watch({ projectRoot: fixtureRoot, subscriber })),
  )
  const writesStart = performance.now()
  await Promise.all(
    Array.from({ length: WATCH_WRITES }, (_, index) =>
      writeFile(path.join(writesRoot, `w${String(index)}.txt`), String(index)),
    ),
  )
  const writesDone = performance.now()
  const timeout = setTimeout(() => resolveSeen?.(), WATCH_TIMEOUT_MS)
  await seen
  clearTimeout(timeout)
  clearTimeout(quietTimer)
  await run(workspace.unwatch({ projectRoot: fixtureRoot, subscriberId: subscriber.id }))
  await rm(writesRoot, { recursive: true, force: true })
  return {
    [`${label}WatchStartMs`]: watchStartMs,
    [`${label}Watch1000FromFirstWriteMs`]: lastDelivery - writesStart,
    [`${label}Watch1000AfterLastWriteMs`]: lastDelivery - writesDone,
    [`${label}WatchDeliveredPaths`]: changed.has('*') ? WATCH_WRITES : changed.size,
  }
}

async function syntaxMetrics() {
  const syntaxRoot = path.join(scratch, 'syntax')
  await rm(syntaxRoot, { recursive: true, force: true })
  const project = path.join(syntaxRoot, 'project')
  const projectThemes = path.join(project, '.openwaggle', 'themes')
  await mkdir(projectThemes, { recursive: true })
  const theme = (name: string) =>
    JSON.stringify({
      name,
      type: 'dark',
      colors: { 'editor.background': '#101010' },
      tokenColors: [{ scope: 'keyword', settings: { foreground: '#ff0000' } }],
    })
  const sourcePath = path.join(syntaxRoot, 'source.json')
  await writeFile(sourcePath, theme('Source'))
  for (const name of ['One', 'Two', 'Three']) {
    await writeFile(path.join(projectThemes, `${name}.json`), theme(name))
  }
  const resourcesDirectory = path.join(syntaxRoot, 'installed')
  const syntaxImportMs =
    (await timed(async () => {
      for (let index = 0; index < SYNTAX_IMPORT_RUNS; index += 1) {
        const catalog = await parseSyntaxThemeSource(sourcePath, 'user')
        await applySyntaxThemePreview(resourcesDirectory, {
          token: String(index),
          sourcePath,
          ...catalog,
          replacements: [],
          warnings: [],
        })
      }
    })) / SYNTAX_IMPORT_RUNS
  const syntaxCatalogMs =
    (await timed(async () => {
      for (let index = 0; index < SYNTAX_CATALOG_RUNS; index += 1) {
        await listInstalledSyntaxThemes(resourcesDirectory, project)
      }
    })) / SYNTAX_CATALOG_RUNS
  return { syntaxImportMs, syntaxCatalogMs }
}

const metrics = {
  ...(await searchMetrics()),
  ...(await readMetrics()),
  ...(await watchMetrics(process.platform, 'native')),
  ...(await watchMetrics('linux', 'chokidar')),
  ...(await syntaxMetrics()),
}
const rounded = Object.fromEntries(
  Object.entries(metrics).map(([key, value]) => [key, Math.round(value * ROUNDING) / ROUNDING]),
)
process.stdout.write(`${JSON.stringify(rounded)}\n`)
process.exit(0)
