import type {
  UsageCostLayoutQuery,
  UsageCostLayoutResult,
  UsageCostQuery,
  UsageCostSessionQuery,
  UsageCostView,
  UsageCostSessionsResult,
} from '@shared/types/usage-cost'
import {
  aggregateUsageCostView,
  rangeStartForPreset,
  selectUsageCostSessions,
  type UsageCostDisplayContext,
  type UsageCostManagedWorktree,
} from '../domain/usage-cost/usage-cost-aggregate'
import {
  aggregateUsageCostLayout,
  type UsageCostKnownSession,
} from '../domain/usage-cost/usage-cost-layout'
import type { UsageCostScanner } from '../ports/usage-cost'

/**
 * Usage & Cost application service (CONTEXT.md: Usage & Cost view). Scans
 * through the port, aggregates in the pure domain, and returns view DTOs.
 * Scanning happens on demand only: nothing here runs at startup or in the
 * background (the freshness contract lives in the view, not in a daemon).
 */
export interface UsageCostService {
  readonly getView: (query: UsageCostQuery) => Promise<UsageCostView>
  readonly getSessions: (query: UsageCostSessionQuery) => Promise<UsageCostSessionsResult>
  readonly getLayout: (
    query: UsageCostLayoutQuery,
    knownSessions?: readonly UsageCostKnownSession[],
  ) => Promise<UsageCostLayoutResult>
}

/**
 * Display and project-resolution context composed from settings and Workspace records in the
 * operation. When a cwd is not a worktree with a git pointer, `managedWorktrees` attributes it to
 * the project of the managed worktree it was, and `knownProjects` to the project it sits inside.
 */
export interface UsageCostServiceContext extends UsageCostDisplayContext {
  readonly knownProjects: readonly string[]
  readonly managedWorktrees: readonly UsageCostManagedWorktree[]
}

export function createUsageCostService(
  scanner: UsageCostScanner,
  context: UsageCostServiceContext,
) {
  const getView = async (query: UsageCostQuery) => {
    const now = new Date()
    const collected = await scanner.collectSessions({
      rangeStartMs: rangeStartForPreset(query.preset, now),
      knownProjects: context.knownProjects,
      managedWorktrees: context.managedWorktrees,
    })
    return aggregateUsageCostView({ ...collected, display: context }, query, now)
  }

  const getSessions = async (query: UsageCostSessionQuery) => {
    const now = new Date()
    const collected = await scanner.collectSessions({
      rangeStartMs: rangeStartForPreset(query.preset, now),
      knownProjects: context.knownProjects,
      managedWorktrees: context.managedWorktrees,
    })
    const sessions = selectUsageCostSessions({ ...collected, display: context }, query, now)
    return { query, sessions, generatedAtMs: now.getTime() }
  }

  const getLayout: UsageCostService['getLayout'] = async (query, knownSessions) => {
    const now = new Date()
    const collected = await scanner.collectSessions({
      rangeStartMs: rangeStartForPreset(query.preset, now),
      knownProjects: context.knownProjects,
      managedWorktrees: context.managedWorktrees,
    })
    return aggregateUsageCostLayout(
      { ...collected, display: context, ...(knownSessions === undefined ? {} : { knownSessions }) },
      query,
      now,
    )
  }

  const service: UsageCostService = { getView, getSessions, getLayout }
  return service
}
