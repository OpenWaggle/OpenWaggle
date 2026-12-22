import { calculateCost, type Usage as PiUsage } from '@earendil-works/pi-ai'
import { builtinModels } from '@earendil-works/pi-ai/providers/all'
import { getAgentDir } from '@earendil-works/pi-coding-agent'
import type {
  UsageCostManagedWorktree,
  UsageCostRecordTokens,
  UsageCostScanSession,
} from '../../../domain/usage-cost/usage-cost-aggregate'
import { appPaths } from '../../../host-shell/app-paths'
import { isMissingPath } from '../../../platform/platform-file-errors'
import { platformPath } from '../../../platform/platform-services'
import { makeAsyncEventLoopSlicer } from '../../../utils/event-loop-slice'
import { temporaryDirectory } from '../../platform/platform-info'
import { parseSessionFile, USAGE_COST_PARSER_VERSION } from './pi-usage-cost-parse'
import {
  createFileUsageCostSummaryStore,
  createSummaryCache,
  listSessionFileStates,
  type UsageCostSessionSummary,
  type UsageCostSummaryEntry,
  type UsageCostSummaryStore,
} from './pi-usage-cost-files'
import {
  attributeOwningProject,
  createProjectResolver,
  knownWorktreeLayouts,
  projectsByFolderName,
  type WorktreeLayout,
} from '../pi-session-project-paths'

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
    /** Pi's name of each `provider/model` the sessions used, where Pi knows the model. */
    readonly modelNames: Readonly<Record<string, string>>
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
  /**
   * Pi's catalog entry of a model: its price, compared to reuse a summary whose estimates used it,
   * and its name. Defaults to Pi's catalog; without an estimator of its own a test prices nothing.
   */
  readonly catalog?: UsageCostCatalog
  /** Folders whose layout names the repository of a removed worktree; `knownWorktreeLayouts`. */
  readonly worktreeLayouts?: readonly WorktreeLayout[]
  /** Roots under which a session counts as temporary rather than project-bound. */
  readonly temporaryRoots?: readonly string[]
  /** The longest a scan runs before it lets other work run; `EVENT_LOOP_SLICE_BUDGET_MS`. */
  readonly eventLoopSliceMs?: number
  /** Where parsed summaries outlive the Host run; without one they stay in memory. */
  readonly summaryStore?: UsageCostSummaryStore
}

export function createPiUsageCostScanner(options: CreatePiUsageCostScannerOptions = {}) {
  const estimateCost = options.costEstimator ?? createPiCatalogCostEstimator()
  const catalog =
    options.catalog ??
    (options.costEstimator === undefined ? createPiCatalog() : UNKNOWN_MODEL_CATALOG)
  const layouts = options.worktreeLayouts ?? knownWorktreeLayouts()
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
    const [listing, cache, knownProjectLocations] = await Promise.all([
      listSessionFileStates(sessionsRoot),
      summaries.entries(),
      projects.syncKnownProjects(input.knownProjects),
    ])
    const files = listing.states

    let scannedFilesCached = 0
    const found: UsageCostSessionSummary[] = []
    for (const state of files) {
      // Records are written before the last file write, so a file modified
      // before the window starts cannot contain in-window records.
      if (input.rangeStartMs !== null && state.mtimeMs < input.rangeStartMs) continue
      const cached = cache.get(state.file)
      if (cached && isReusable(cached, state, catalog)) {
        scannedFilesCached += 1
        found.push(cached.summary)
        continue
      }
      const paused = pause()
      if (paused) await paused
      const summary = await parseSessionFile(state.file, estimateCost, pause).catch(
        (error: unknown) => {
          // Deleted since the listing: no longer a session, and not a reason to fail the scan.
          if (isMissingPath(error)) return null
          throw error
        },
      )
      if (summary === null) continue
      cache.set(state.file, {
        size: state.size,
        mtimeMs: state.mtimeMs,
        summary,
        pricing: pricingOf(summary, catalog),
      })
      summaries.markDirty()
      found.push(summary)
    }
    // Forget summaries only of files known to be gone: a folder that failed to read this time
    // would otherwise cost a full re-read of its sessions on the next scan.
    if (listing.complete) {
      const listed = new Set(files.map((state) => state.file))
      for (const file of cache.keys()) {
        if (listed.has(file)) continue
        cache.delete(file)
        summaries.markDirty()
      }
    }
    summaries.persist()

    const identities = await projects.resolveAll(found.map((summary) => summary.cwd))
    const managedWorktrees = input.managedWorktrees ?? []
    const context = {
      managedWorktrees,
      knownProjectLocations,
      layouts,
      projectsByName: projectsByFolderName([
        ...(input.knownProjects ?? []),
        ...managedWorktrees.map((worktree) => worktree.projectPath),
        ...new Set(identities.values()),
      ]),
    }
    return {
      sessions: found.map((summary) =>
        attributeOwningProject(
          { ...summary, resolvedProjectPath: identities.get(summary.cwd ?? '') ?? null },
          context,
        ),
      ),
      modelNames: modelNamesOf(found, catalog),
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
      parserVersion: USAGE_COST_PARSER_VERSION,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }),
  })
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

/** A model's price and name in Pi's catalog, or `null` for a model it does not know. */
export interface UsageCostCatalog {
  readonly model: (provider: string, modelId: string) => { price: string; name: string } | null
}

const UNKNOWN_MODEL_CATALOG: UsageCostCatalog = { model: () => null }

/** Pi's built-in catalog, each model looked up once per Host run. */
export function createPiCatalog() {
  let models: ReturnType<typeof builtinModels> | null = null
  const known = new Map<string, { price: string; name: string } | null>()
  const catalog: UsageCostCatalog = {
    model: (provider, modelId) => {
      const key = modelKey(provider, modelId)
      const cached = known.get(key)
      if (cached !== undefined) return cached
      models ??= builtinModels()
      const model = models.getModel(provider, modelId)
      const entry = model ? { price: JSON.stringify(model.cost), name: model.name } : null
      known.set(key, entry)
      return entry
    },
  }
  return catalog
}

function modelKey(provider: string, modelId: string) {
  return `${provider}/${modelId}`
}

/** No catalog entry: what an unpriced model's summary is reused under until Pi learns its price. */
const NO_PRICE = ''

/** Pi's price of every model the summary used, or `NO_PRICE` for one Pi does not price. */
function pricingOf(summary: UsageCostSessionSummary, catalog: UsageCostCatalog) {
  const pricing: Record<string, string> = {}
  // Every model, not only the estimated ones: a bucket does not say which of its records went
  // through the estimator, and one estimated at a price of 0 must be read again when it changes.
  for (const bucket of summary.buckets) {
    pricing[modelKey(bucket.provider, bucket.modelId)] =
      catalog.model(bucket.provider, bucket.modelId)?.price ?? NO_PRICE
  }
  return pricing
}

/** A kept summary is the file's while its size and mtime hold and Pi's prices it used are unchanged. */
function isReusable(
  entry: UsageCostSummaryEntry,
  state: { readonly size: number; readonly mtimeMs: number },
  catalog: UsageCostCatalog,
) {
  return entry.size === state.size && entry.mtimeMs === state.mtimeMs && pricesHold(entry, catalog)
}

/** Whether Pi's price of every model a kept summary used is still the one it was read with. */
function pricesHold(entry: UsageCostSummaryEntry, catalog: UsageCostCatalog) {
  for (const [key, price] of Object.entries(entry.pricing)) {
    const slash = key.indexOf('/')
    const current = catalog.model(key.slice(0, slash), key.slice(slash + 1))?.price ?? NO_PRICE
    if (current !== price) return false
  }
  return true
}

/**
 * Regions Pi appends to a model's name for a regional deployment, as in "Claude Opus 5.5 (EU)":
 * the same model, so the Models layout lists it once. Other suffixes (Batch, Fast, a date) name
 * a different offering and stay.
 */
const REGION_SUFFIX = /\s*\((?:US|EU|Global|APAC|AU|JP|India|Canada|CA|GovCloud)\)\s*$/u

function modelNamesOf(summaries: readonly UsageCostSessionSummary[], catalog: UsageCostCatalog) {
  const names: Record<string, string> = {}
  for (const summary of summaries) {
    for (const bucket of summary.buckets) {
      const key = modelKey(bucket.provider, bucket.modelId)
      if (key in names) continue
      const name = catalog.model(bucket.provider, bucket.modelId)?.name
      if (name !== undefined) names[key] = name.replace(REGION_SUFFIX, '')
    }
  }
  return names
}
