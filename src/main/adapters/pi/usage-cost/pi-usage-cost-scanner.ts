import { calculateCost, type Usage as PiUsage } from '@earendil-works/pi-ai'
import { builtinModels } from '@earendil-works/pi-ai/providers/all'
import { getAgentDir } from '@earendil-works/pi-coding-agent'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import type {
  UsageCostRecordTokens,
  UsageCostScanSession,
} from '../../../domain/usage-cost/usage-cost-aggregate'
import {
  isPathInsideProject,
  owningProject,
  type ProjectLocation,
  projectLocations,
} from '../pi-session-project-paths'
import { platformPath, runPlatformEffect } from '../../../platform/platform-services'
import { makeAsyncEventLoopSlicer } from '../../../utils/event-loop-slice'
import { temporaryDirectory } from '../../platform/platform-info'
import { parseSessionFile } from './pi-usage-cost-parse'
import { fileModifiedMs, fileSizeBytes } from '../../../platform/platform-file-errors'

/**
 * Pi session scanner for the Usage & Cost view. Parses Pi's own session
 * records — the same records `pi` writes — and caches parsed files by
 * `(size, mtime)` because transcripts are append-only: an unchanged file can
 * never yield different usage.
 */

const PI_SESSION_FILE_SUFFIX = '.jsonl'
/** A directory that cannot be listed lists nothing. */
const NO_ENTRIES: readonly string[] = []

/**
 * Parsed-session cache bound. Histories beyond this many most-recently-modified
 * files are re-parsed on the next scan instead of being held in memory.
 */
const MAX_CACHED_SESSION_FILES = 1500

export type UsageCostEstimator = (
  provider: string,
  modelId: string,
  tokens: UsageCostRecordTokens,
) => number | null

export interface PiUsageCostScanner {
  readonly collectSessions: (input: {
    /** Inclusive lower record-time bound; `null` scans every file. */
    readonly rangeStartMs: number | null
    /** OpenWaggle's known project paths, for attributing sessions to the project a cwd sits inside. */
    readonly knownProjects?: readonly string[]
  }) => Promise<{
    readonly sessions: readonly UsageCostScanSession[]
    readonly stats: {
      readonly scannedFiles: number
      readonly scannedFilesCached: number
      readonly scanDurationMs: number
    }
  }>
}

export interface CreatePiUsageCostScannerOptions {
  readonly sessionsRoot?: string
  /** Defaults to Pi's own model catalog via `calculateCost`. */
  readonly costEstimator?: UsageCostEstimator
  /** Roots under which a session counts as temporary rather than project-bound. */
  readonly temporaryRoots?: readonly string[]
  /** The longest a scan runs before it lets other work run; `EVENT_LOOP_SLICE_BUDGET_MS`. */
  readonly eventLoopSliceMs?: number
}

interface SessionCacheEntry {
  readonly size: number
  readonly mtimeMs: number
  readonly session: UsageCostScanSession
}

/**
 * Structural project resolution. A managed worktree is a real git worktree, so
 * its `.git` pointer names the primary repository — the project identity is
 * resolved from git itself, never from the UUID worktree folder name.
 */
export function resolvePrimaryRepositoryFromGitDir(gitDir: string) {
  const normalized = gitDir.replace(/\\/g, '/')
  const hadWorktreeSuffix = /\/worktrees\/[^/]+$/.test(normalized)
  const withoutWorktree = normalized.replace(/\/worktrees\/[^/]+$/, '')
  if (!hadWorktreeSuffix) {
    if (!withoutWorktree.endsWith('/.git')) return null
    return withoutWorktree.slice(0, -'/.git'.length)
  }
  const primary = withoutWorktree.endsWith('/.git')
    ? withoutWorktree.slice(0, -'/.git'.length)
    : withoutWorktree
  return primary === '' ? null : primary
}

export function createPiUsageCostScanner(options: CreatePiUsageCostScannerOptions = {}) {
  const cache = new Map<string, SessionCacheEntry>()
  const estimateCost = options.costEstimator ?? createPiCatalogCostEstimator()
  const projectIdentityByCwd = new Map<string, string | null>()
  const temporaryRoots = (
    options.temporaryRoots ?? ['/private/tmp', '/tmp', temporaryDirectory()]
  ).toSorted((a, b) => b.length - a.length)
  let knownProjectLocations: readonly ProjectLocation[] = []
  let knownProjectsSource = ''

  /** The scan in progress; another waits for it, then finds the files it parsed cached. */
  let scanning: Promise<unknown> = Promise.resolve()

  /**
   * One scan at a time: the view asks for its totals and its session list together, and two
   * scans side by side would each parse every file the cache does not hold.
   */
  const collectSessions: PiUsageCostScanner['collectSessions'] = (input) => {
    const scan = scanning.then(() => scanSessions(input))
    scanning = scan.catch(() => undefined)
    return scan
  }

  const scanSessions: PiUsageCostScanner['collectSessions'] = async (input) => {
    const startedAt = Date.now()
    // The Session Host scans on the event loop every Run's stream shares, so it lets other work
    // run at least every slice, between files and between the lines of a large one.
    const pause = makeAsyncEventLoopSlicer(options.eventLoopSliceMs)
    const sessionsRoot = options.sessionsRoot ?? platformPath().join(getAgentDir(), 'sessions')
    const files = await listSessionFiles(sessionsRoot)
    knownProjectLocations = await syncKnownProjectLocations(input.knownProjects)

    let scannedFilesCached = 0
    const sessions: UsageCostScanSession[] = []
    for (const file of files) {
      const paused = pause()
      if (paused) await paused
      const fileStat = await fileState(file)
      // Records are written before the last file write, so a file modified
      // before the window starts cannot contain in-window records.
      if (input.rangeStartMs !== null && fileStat.mtimeMs < input.rangeStartMs) continue

      const cached = cache.get(file)
      if (cached && cached.size === fileStat.size && cached.mtimeMs === fileStat.mtimeMs) {
        scannedFilesCached += 1
        sessions.push(cached.session)
        continue
      }

      const parsed = await parseSessionFile(file, estimateCost, pause)
      const session = {
        ...parsed,
        resolvedProjectPath: await resolveProjectIdentity(parsed.cwd),
      }
      cache.set(file, { size: fileStat.size, mtimeMs: fileStat.mtimeMs, session })
      sessions.push(session)
    }
    evictOldestCacheEntries()

    return {
      sessions: sessions.map(attributeToKnownProject),
      stats: {
        scannedFiles: files.length,
        scannedFilesCached,
        scanDurationMs: Date.now() - startedAt,
      },
    }
  }

  /** Longest temporary root wins, so a scratch dir inside `/tmp` still resolves to its exact root. */
  async function resolveProjectIdentity(cwd: string | null) {
    if (cwd === null) return null
    const cachedIdentity = projectIdentityByCwd.get(cwd)
    if (cachedIdentity !== undefined) return cachedIdentity
    const identity =
      temporaryRoots.find((root) => isPathInsideProject(cwd, root)) ??
      (await resolveWorktreePrimaryRepository(cwd))
    projectIdentityByCwd.set(cwd, identity)
    return identity
  }

  async function resolveWorktreePrimaryRepository(cwd: string) {
    const pointer = await runPlatformEffect(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        return yield* fs.readFileString(path.join(cwd, '.git'), 'utf8')
      }).pipe(Effect.orElseSucceed(() => null)),
    )
    if (pointer === null) return null
    if (!pointer.startsWith('gitdir:')) return null
    return resolvePrimaryRepositoryFromGitDir(pointer.slice('gitdir:'.length).trim())
  }

  async function syncKnownProjectLocations(knownProjects: readonly string[] | undefined) {
    const source = (knownProjects ?? []).join('\u0000')
    if (source === knownProjectsSource) return knownProjectLocations
    knownProjectsSource = source
    knownProjectLocations = await projectLocations(knownProjects ?? [])
    return knownProjectLocations
  }

  function attributeToKnownProject(session: UsageCostScanSession) {
    if (session.resolvedProjectPath !== null || session.cwd === null) return session
    const owner = owningProject(session.cwd, knownProjectLocations)
    if (owner === null) return session
    return { ...session, resolvedProjectPath: owner }
  }

  function evictOldestCacheEntries() {
    while (cache.size > MAX_CACHED_SESSION_FILES) {
      let oldestKey: string | null = null
      let oldestMtime = Number.POSITIVE_INFINITY
      for (const [key, entry] of cache) {
        if (entry.mtimeMs < oldestMtime) {
          oldestMtime = entry.mtimeMs
          oldestKey = key
        }
      }
      if (oldestKey === null) break
      cache.delete(oldestKey)
    }
  }

  return { collectSessions }
}

function fileState(file: string) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const info = yield* fs.stat(file)
      return { size: fileSizeBytes(info), mtimeMs: fileModifiedMs(info) }
    }),
  )
}

function listSessionFiles(sessionsRoot: string) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directoryNames = yield* fs
        .readDirectory(sessionsRoot)
        .pipe(Effect.orElseSucceed(() => NO_ENTRIES))
      // A directory that cannot be listed adds nothing; the others keep their order.
      const listed = yield* Effect.forEach(
        directoryNames,
        (directoryName) => {
          const directory = path.join(sessionsRoot, directoryName)
          return fs.readDirectory(directory).pipe(
            Effect.orElseSucceed(() => NO_ENTRIES),
            Effect.map((entries) =>
              entries
                .filter((entry) => entry.endsWith(PI_SESSION_FILE_SUFFIX))
                .map((entry) => path.join(directory, entry)),
            ),
          )
        },
        { concurrency: 'unbounded' },
      )
      return listed.flat()
    }),
  )
}

/**
 * Cost tier 2 (CONTEXT.md: Cost tier): compute the cost from Pi's own model
 * rates — the same `calculateCost` Pi uses — for records written without a
 * cost. Returns `null` for models the catalog does not know (Cost tier 3).
 */
export function createPiCatalogCostEstimator() {
  // `createModels()` alone registers no providers, so every lookup missed and no record was ever
  // estimated; `builtinModels()` is the same collection with Pi's built-in catalog registered.
  let models: ReturnType<typeof builtinModels> | null = null
  return ((provider, modelId, tokens) => {
    models ??= builtinModels()
    const model = models.getModel(provider, modelId)
    if (!model) return null
    const usage: PiUsage = {
      ...tokens,
      totalTokens: tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    }
    return calculateCost(model, usage).total
  }) satisfies UsageCostEstimator
}
