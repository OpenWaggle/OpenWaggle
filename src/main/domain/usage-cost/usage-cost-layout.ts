import { match } from '@diegogbrisa/ts-match'
import type {
  UsageCostLayoutHive,
  UsageCostLayoutModel,
  UsageCostLayoutProject,
  UsageCostLayoutQuery,
  UsageCostLayoutResult,
  UsageCostLayoutSession,
} from '@shared/types/usage-cost'
import {
  addUsageCostBucket,
  localDayKey,
  localDaysBetween,
  type MutableUsageCostBucket,
  newUsageCostBucket,
  rangeStartDayForPreset,
  rangeStartForPreset,
  type UsageCostDayBucket,
  usageCostDayWindow,
  type AggregateUsageCostViewInput,
  byUsageCostSpend,
  projectIdentityFor,
  projectPathOfKey,
  ranInWorktree,
  sessionMatchesOrigin,
  type UsageCostScanSession,
} from './usage-cost-session'

/**
 * The Usage & Cost page's Usage layouts (docs/specs/usage-cost-layouts.md): Projects, Models, and
 * Hives & sessions, each answered on its own from the same scanned sessions. Pure.
 */

/** What OpenWaggle knows of a Pi session file: its Session, title, Hive and worktree branch. */
export interface UsageCostKnownSession {
  readonly piSessionFile: string
  readonly sessionId: string
  readonly title: string | null
  /** The Queen of the Hive the Session works in, or `null` for a Session that is no Worker. */
  readonly hiveRootSessionId: string | null
  readonly worktreeBranch: string | null
}

export interface AggregateUsageCostLayoutInput extends AggregateUsageCostViewInput {
  /** OpenWaggle's Sessions, read only for the Hives & sessions layout. */
  readonly knownSessions?: readonly UsageCostKnownSession[]
}

/** The most expensive sessions overall, and of each project, that the layout lists. */
const TOP_SESSIONS_OVERALL = 50
const TOP_SESSIONS_PER_PROJECT = 10

interface SessionUsage {
  readonly session: UsageCostScanSession
  readonly project: ReturnType<typeof projectIdentityFor>
  readonly total: MutableUsageCostBucket
  readonly buckets: readonly UsageCostDayBucket[]
}

/** Every session of the query's origin with usage in its range, with its in-range buckets. */
function sessionsInRange(
  input: AggregateUsageCostLayoutInput,
  query: UsageCostLayoutQuery,
  now: Date,
) {
  const inRange = usageCostDayWindow(query.preset, now)
  const result: SessionUsage[] = []
  for (const session of input.sessions) {
    if (!sessionMatchesOrigin(session.origin, query.origin)) continue
    const buckets = session.buckets.filter((bucket) => inRange(bucket.day))
    if (buckets.length === 0) continue
    const total = newUsageCostBucket()
    for (const bucket of buckets) addUsageCostBucket(total, bucket)
    result.push({ session, project: projectIdentityFor(session, input.display), total, buckets })
  }
  return result
}

type ModelProjectBucket = MutableUsageCostBucket & {
  projectPath: string | null
  projectLabel: string
}

function projectsLayout(usages: readonly SessionUsage[], query: UsageCostLayoutQuery, now: Date) {
  const rows = new Map<
    string,
    {
      row: MutableUsageCostBucket
      days: Map<string, MutableUsageCostBucket>
      worktrees: Set<string>
      sessions: number
      project: SessionUsage['project']
    }
  >()
  let firstDay: string | null = null
  for (const usage of usages) {
    const entry = rows.get(usage.project.key) ?? {
      row: newUsageCostBucket(),
      days: new Map<string, MutableUsageCostBucket>(),
      worktrees: new Set<string>(),
      sessions: 0,
      project: usage.project,
    }
    entry.sessions += 1
    addUsageCostBucket(entry.row, usage.total)
    if (usage.session.cwd !== null && ranInWorktree(usage.session)) {
      entry.worktrees.add(usage.session.cwd)
    }
    for (const bucket of usage.buckets) {
      const day = entry.days.get(bucket.day) ?? newUsageCostBucket()
      addUsageCostBucket(day, bucket)
      entry.days.set(bucket.day, day)
      if (firstDay === null || bucket.day < firstDay) firstDay = bucket.day
    }
    rows.set(usage.project.key, entry)
  }
  const today = localDayKey(now.getTime())
  const startDay = rangeStartDayForPreset(query.preset, now) ?? firstDay ?? today
  const projects = [...rows.values()]
    .map(
      (entry) =>
        ({
          ...entry.row,
          projectPath: projectPathOfKey(entry.project.key),
          projectLabel: entry.project.label,
          detail: entry.project.detail,
          sessionCount: entry.sessions,
          worktreeCount: entry.worktrees.size,
          days: [...entry.days.entries()]
            .map(([day, bucket]) => ({ day, ...bucket }))
            .sort((a, b) => a.day.localeCompare(b.day)),
        }) satisfies UsageCostLayoutProject,
    )
    .sort(byUsageCostSpend)
  return { days: localDaysBetween(startDay, today), projects }
}

type ModelVariantBucket = MutableUsageCostBucket & { provider: string; modelId: string }

interface ModelRowBuilder {
  row: Omit<UsageCostLayoutModel, 'projects' | 'variants'> & MutableUsageCostBucket
  variants: Map<string, ModelVariantBucket>
  projects: Map<string, ModelProjectBucket>
}

/** One row per model name Pi gives (regional deployments together), else per provider and id. */
function modelRowIdentity(
  provider: string,
  modelId: string,
  modelNames: Readonly<Record<string, string>>,
) {
  const name = modelNames[`${provider}/${modelId}`]
  return name === undefined
    ? { key: `${provider}/${modelId}`, name: modelId }
    : { key: `name:${name}`, name }
}

function modelsLayout(
  usages: readonly SessionUsage[],
  modelNames: Readonly<Record<string, string>>,
) {
  const models = new Map<string, ModelRowBuilder>()
  for (const usage of usages) {
    for (const bucket of usage.buckets) {
      const identity = modelRowIdentity(bucket.provider, bucket.modelId, modelNames)
      const model = models.get(identity.key) ?? {
        row: { ...identity, ...newUsageCostBucket() },
        variants: new Map<string, ModelVariantBucket>(),
        projects: new Map<string, ModelProjectBucket>(),
      }
      addUsageCostBucket(model.row, bucket)
      const variantKey = `${bucket.provider}/${bucket.modelId}`
      const variant = model.variants.get(variantKey) ?? {
        provider: bucket.provider,
        modelId: bucket.modelId,
        ...newUsageCostBucket(),
      }
      addUsageCostBucket(variant, bucket)
      model.variants.set(variantKey, variant)
      const project = model.projects.get(usage.project.key) ?? {
        projectPath: projectPathOfKey(usage.project.key),
        projectLabel: usage.project.label,
        ...newUsageCostBucket(),
      }
      addUsageCostBucket(project, bucket)
      model.projects.set(usage.project.key, project)
      models.set(identity.key, model)
    }
  }
  return [...models.values()]
    .map(
      (model) =>
        ({
          ...model.row,
          variants: [...model.variants.values()]
            .sort(byUsageCostSpend)
            .map(({ provider, modelId }) => ({ provider, modelId })),
          projects: [...model.projects.values()].sort(byUsageCostSpend),
        }) satisfies UsageCostLayoutModel,
    )
    .sort(byUsageCostSpend)
}

function sessionRow(usage: SessionUsage, known: UsageCostKnownSession | undefined) {
  return {
    ...usage.total,
    projectPath: projectPathOfKey(usage.project.key),
    projectLabel: usage.project.label,
    sessionId: known?.sessionId ?? usage.session.sessionId,
    title: known?.title ?? usage.session.title,
    file: usage.session.file,
    worktreeBranch: known?.worktreeBranch ?? null,
    origin: usage.session.origin,
    lastActivityMs: usage.session.lastActivityMs,
  } satisfies UsageCostLayoutSession
}

/** The top sessions overall, plus the top ones of every project so a project filter keeps rows. */
function topSessions(rows: readonly UsageCostLayoutSession[]) {
  const ranked = [...rows].sort(byUsageCostSpend)
  const kept = new Set(ranked.slice(0, TOP_SESSIONS_OVERALL))
  const perProject = new Map<string | null, number>()
  for (const row of ranked) {
    const count = perProject.get(row.projectPath) ?? 0
    if (count < TOP_SESSIONS_PER_PROJECT) kept.add(row)
    perProject.set(row.projectPath, count + 1)
  }
  return ranked.filter((row) => kept.has(row))
}

function hivesLayout(
  usages: readonly SessionUsage[],
  knownSessions: readonly UsageCostKnownSession[],
) {
  const knownByFile = new Map(knownSessions.map((known) => [known.piSessionFile, known]))
  const knownById = new Map(knownSessions.map((known) => [known.sessionId, known]))
  const rows = usages.map((usage) => ({ usage, known: knownByFile.get(usage.session.file) }))
  const hives = new Map<
    string,
    {
      total: MutableUsageCostBucket
      workers: Set<string>
      root: SessionUsage | null
      first: SessionUsage
    }
  >()
  for (const { usage, known } of rows) {
    if (known === undefined) continue
    const rootId = known.hiveRootSessionId ?? known.sessionId
    const hive = hives.get(rootId) ?? {
      total: newUsageCostBucket(),
      workers: new Set(),
      root: null,
      first: usage,
    }
    addUsageCostBucket(hive.total, usage.total)
    if (known.sessionId === rootId) hive.root = usage
    else hive.workers.add(known.sessionId)
    hives.set(rootId, hive)
  }
  const hiveRows = [...hives.entries()]
    .filter(([, hive]) => hive.workers.size > 0)
    .map(([rootId, hive]) => {
      const owner = hive.root ?? hive.first
      return {
        ...hive.total,
        projectPath: projectPathOfKey(owner.project.key),
        projectLabel: owner.project.label,
        rootSessionId: rootId,
        title: knownById.get(rootId)?.title ?? hive.root?.session.title ?? null,
        workerCount: hive.workers.size,
      } satisfies UsageCostLayoutHive
    })
    .sort(byUsageCostSpend)
  return {
    hives: hiveRows,
    sessions: topSessions(rows.map(({ usage, known }) => sessionRow(usage, known))),
  }
}

/** One Usage layout of the page for a range and origin. */
export function aggregateUsageCostLayout(
  input: AggregateUsageCostLayoutInput,
  query: UsageCostLayoutQuery,
  now: Date,
) {
  const usages = sessionsInRange(input, query, now)
  const common = {
    query,
    generatedAtMs: now.getTime(),
    rangeStartMs: rangeStartForPreset(query.preset, now),
    rangeEndMs: now.getTime(),
    scannedFiles: input.stats.scannedFiles,
    scannedFilesCached: input.stats.scannedFilesCached,
    scanDurationMs: input.stats.scanDurationMs,
  }
  const result: UsageCostLayoutResult = match(query.layout)
    .with('projects', () => ({
      ...common,
      layout: 'projects' as const,
      ...projectsLayout(usages, query, now),
    }))
    .with('models', () => ({
      ...common,
      layout: 'models' as const,
      models: modelsLayout(usages, input.modelNames ?? {}),
    }))
    .with('hives', () => ({
      ...common,
      layout: 'hives' as const,
      ...hivesLayout(usages, input.knownSessions ?? []),
    }))
    .exhaustive()
  return result
}
