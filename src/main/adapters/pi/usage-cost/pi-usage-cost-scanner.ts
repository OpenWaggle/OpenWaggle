import { calculateCost, type Usage as PiUsage } from '@earendil-works/pi-ai'
import { builtinModels } from '@earendil-works/pi-ai/providers/all'
import { getAgentDir, VERSION as PI_VERSION } from '@earendil-works/pi-coding-agent'
import type {
  UsageCostManagedWorktree,
  UsageCostRecordTokens,
  UsageCostScanSession,
} from '../../../domain/usage-cost/usage-cost-aggregate'
import {
  isPathInsideProject,
  owningProject,
  type ProjectLocation,
  projectLocations,
} from '../pi-session-project-paths'
import { appPaths } from '../../../host-shell/app-paths'
import { createLogger } from '../../../logger'
import { platformPath } from '../../../platform/platform-services'
import { makeAsyncEventLoopSlicer } from '../../../utils/event-loop-slice'
import { temporaryDirectory } from '../../platform/platform-info'
import { listSessionFileStates, readGitPointer } from './pi-usage-cost-files'
import { parseSessionFile } from './pi-usage-cost-parse'
import {
  createFileUsageCostSummaryStore,
  type UsageCostSessionSummary,
  type UsageCostSummaryEntry,
  type UsageCostSummaryStore,
} from './pi-usage-cost-summary-store'

/**
 * Pi session scanner for the Usage & Cost view. Parses Pi's own session records — the same
 * records `pi` writes — into one summary per file, and reuses a summary while its file's
 * `(size, mtime)` hold, because transcripts are append-only: an unchanged file can never yield
 * different usage. Summaries outlive the Host run through the summary store.
 */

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
    /** OpenWaggle's managed worktrees, for sessions whose worktree folder has been removed. */
    readonly managedWorktrees?: readonly UsageCostManagedWorktree[]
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
  /** Where parsed summaries outlive the Host run; without one they stay in memory. */
  readonly summaryStore?: UsageCostSummaryStore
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
  const estimateCost = options.costEstimator ?? createPiCatalogCostEstimator()
  const projects = createProjectResolver(
    (options.temporaryRoots ?? ['/private/tmp', '/tmp', temporaryDirectory()]).toSorted(
      (a, b) => b.length - a.length,
    ),
  )
  const summaries = createSummaryCache(options.summaryStore)

  /** The scan in progress; another waits for it, then finds the files it parsed cached. */
  let scanning: Promise<unknown> = Promise.resolve()

  /**
   * One scan at a time: the page asks for several layouts together, and two scans side by side
   * would each parse every file the cache does not hold.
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
    const [files, cache, knownProjectLocations] = await Promise.all([
      listSessionFileStates(sessionsRoot),
      summaries.entries(),
      projects.syncKnownProjects(input.knownProjects),
    ])

    let scannedFilesCached = 0
    const found: UsageCostSessionSummary[] = []
    for (const state of files) {
      // Records are written before the last file write, so a file modified
      // before the window starts cannot contain in-window records.
      if (input.rangeStartMs !== null && state.mtimeMs < input.rangeStartMs) continue
      const cached = cache.get(state.file)
      if (cached && cached.size === state.size && cached.mtimeMs === state.mtimeMs) {
        scannedFilesCached += 1
        found.push(cached.summary)
        continue
      }
      const paused = pause()
      if (paused) await paused
      const summary = await parseSessionFile(state.file, estimateCost, pause)
      cache.set(state.file, { size: state.size, mtimeMs: state.mtimeMs, summary })
      summaries.markDirty()
      found.push(summary)
    }
    const listed = new Set(files.map((state) => state.file))
    for (const file of cache.keys()) {
      if (listed.has(file)) continue
      cache.delete(file)
      summaries.markDirty()
    }
    summaries.persist()

    const identities = await projects.resolveAll(found.map((summary) => summary.cwd))
    const managedWorktrees = input.managedWorktrees ?? []
    return {
      sessions: found.map((summary) =>
        attributeOwningProject(
          { ...summary, resolvedProjectPath: identities.get(summary.cwd ?? '') ?? null },
          managedWorktrees,
          knownProjectLocations,
        ),
      ),
      stats: {
        scannedFiles: files.length,
        scannedFilesCached,
        scanDurationMs: Date.now() - startedAt,
      },
    }
  }

  return { collectSessions }
}

/** The Session Host's scanner: summaries kept in `userData/usage-cost/` between Host runs. */
export function createHostPiUsageCostScanner() {
  // Resolved when the store is first read: the Host binds its paths before it serves a request.
  const file = () =>
    platformPath().join(appPaths.userData(), 'usage-cost', 'session-summaries.json')
  return createPiUsageCostScanner({
    summaryStore: createFileUsageCostSummaryStore(file, {
      piVersion: PI_VERSION,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }),
  })
}

/** Distinct cwds read side by side when resolving their projects. */
const PROJECT_RESOLUTION_CONCURRENCY = 16

/**
 * Resolves each cwd to its project once per Host run: a temporary root (longest wins, so a scratch
 * folder inside `/tmp` still resolves to its exact root) or a worktree's primary repository.
 */
function createProjectResolver(temporaryRoots: readonly string[]) {
  const identityByCwd = new Map<string, string | null>()
  let knownProjectLocations: readonly ProjectLocation[] = []
  let knownProjectsSource = ''

  async function resolve(cwd: string) {
    const identity =
      temporaryRoots.find((root) => isPathInsideProject(cwd, root)) ??
      (await resolveWorktreePrimaryRepository(cwd))
    identityByCwd.set(cwd, identity)
  }

  async function resolveAll(cwds: readonly (string | null)[]) {
    const pending = [
      ...new Set(cwds.filter((cwd): cwd is string => cwd !== null && !identityByCwd.has(cwd))),
    ]
    for (let start = 0; start < pending.length; start += PROJECT_RESOLUTION_CONCURRENCY) {
      await Promise.all(pending.slice(start, start + PROJECT_RESOLUTION_CONCURRENCY).map(resolve))
    }
    return identityByCwd
  }

  async function syncKnownProjects(knownProjects: readonly string[] | undefined) {
    const source = (knownProjects ?? []).join('\u0000')
    if (source === knownProjectsSource) return knownProjectLocations
    knownProjectsSource = source
    knownProjectLocations = await projectLocations(knownProjects ?? [])
    return knownProjectLocations
  }

  return { resolveAll, syncKnownProjects }
}

async function resolveWorktreePrimaryRepository(cwd: string) {
  const pointer = await readGitPointer(cwd)
  if (pointer === null || !pointer.startsWith('gitdir:')) return null
  return resolvePrimaryRepositoryFromGitDir(pointer.slice('gitdir:'.length).trim())
}

const logger = createLogger('usage-cost-scanner')

/**
 * Parsed summaries by file, loaded once from the store and written back after a scan that changed
 * them. Writing never holds up an answer, and one write runs at a time.
 */
function createSummaryCache(store: UsageCostSummaryStore | undefined) {
  let loaded: Promise<Map<string, UsageCostSummaryEntry>> | null = null
  let dirty = false
  let writing: Promise<void> = Promise.resolve()

  function entries() {
    loaded ??= (store?.load() ?? Promise.resolve(new Map())).then(
      (stored) => new Map(stored),
      (error: unknown) => {
        logger.warn('Reading Usage & Cost summaries failed', { error: String(error) })
        return new Map()
      },
    )
    return loaded
  }

  function markDirty() {
    dirty = true
  }

  function persist() {
    if (store === undefined) return
    writing = writing
      .then(async () => {
        if (!dirty) return
        dirty = false
        await store.save(await entries())
      })
      .catch((error: unknown) => {
        logger.warn('Saving Usage & Cost summaries failed', { error: String(error) })
      })
  }

  return { entries, markDirty, persist }
}

/**
 * A cwd git could not resolve belongs to the managed worktree it sits in, whose folder may be gone,
 * and otherwise to the known project that contains it.
 */
function attributeOwningProject(
  session: UsageCostScanSession,
  managedWorktrees: readonly UsageCostManagedWorktree[],
  knownProjectLocations: readonly ProjectLocation[],
) {
  if (session.resolvedProjectPath !== null || session.cwd === null) return session
  const owner =
    managedWorktreeProject(session.cwd, managedWorktrees) ??
    owningProject(session.cwd, knownProjectLocations)
  if (owner === null) return session
  return { ...session, resolvedProjectPath: owner }
}

/** The project of the most specific managed worktree `cwd` is in. */
function managedWorktreeProject(
  cwd: string,
  managedWorktrees: readonly UsageCostManagedWorktree[],
) {
  let owner: UsageCostManagedWorktree | null = null
  for (const worktree of managedWorktrees) {
    if (!isPathInsideProject(cwd, worktree.workingPath)) continue
    if (owner === null || worktree.workingPath.length > owner.workingPath.length) owner = worktree
  }
  return owner?.projectPath ?? null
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
