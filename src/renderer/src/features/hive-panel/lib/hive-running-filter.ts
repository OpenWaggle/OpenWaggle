import { LIVE_RUN_STATUSES } from '@shared/domain/running-workers'
import type { SessionStatus } from '@shared/types/session-status'
import type { HiveSession } from '@/queries/session-hive-contract'
import type { HiveStatusOf } from './hive-tree-model'

/** The live statuses of a Session whose Run the Host still holds: started, working or parked. */
const LIVE_RUN_SESSION_STATUSES: ReadonlySet<SessionStatus> = new Set([
  'connecting',
  'working',
  'awaiting-input',
  'waggle-running',
])

/** Whether a live Session status represents a Run the Host still holds. */
export function isLiveSessionRunning(liveStatus: SessionStatus | undefined) {
  return liveStatus !== undefined && LIVE_RUN_SESSION_STATUSES.has(liveStatus)
}

/**
 * Whether a Hive member runs (ADR 0065): it has an active or connecting Run, the rule the header's
 * `n Workers running` counts by. The window's live status answers first, because it follows each
 * Run start and end as it happens; the Host's latest Run answers for a Session the window has no
 * live status for.
 */
export function isHiveMemberRunning(session: HiveSession, liveStatus: SessionStatus | undefined) {
  if (liveStatus !== undefined) return LIVE_RUN_SESSION_STATUSES.has(liveStatus)
  const status = session.latestRun?.status
  return LIVE_RUN_STATUSES.some((live) => live === status)
}

/** What the Hive panel's Running only filter shows (#639). */
export interface HiveRunningSelection {
  /** Running Workers below the Session the filter is for, among the loaded pages. */
  readonly runningIds: ReadonlySet<string>
  /** Members shown only to keep a running Worker under its parent; their rows are greyed. */
  readonly contextIds: ReadonlySet<string>
  /** The members to show: running Workers and the members on their path up to the Queen. */
  readonly members: readonly HiveSession[]
}

function parentIdOf(session: HiveSession | undefined) {
  const parentId = session?.lineage?.parentSessionId
  return parentId ? String(parentId) : null
}

/**
 * The loaded members between a Worker and the Queen, nearest first, and whether `scopeId` is
 * among them. A parent whose page has not arrived ends the walk: the tree shows the Worker on top.
 */
function pathToQueen(
  member: HiveSession,
  rootId: string,
  scopeId: string,
  byId: ReadonlyMap<string, HiveSession>,
) {
  const path: string[] = []
  let belowScope = scopeId === rootId
  let current = parentIdOf(member)
  while (current !== null && current !== rootId && !path.includes(current)) {
    if (current === scopeId) belowScope = true
    const parent = byId.get(current)
    if (parent === undefined) break
    path.push(current)
    current = parentIdOf(parent)
  }
  return { path, belowScope }
}

/**
 * The Running Workers below `scopeId`, the Session whose header was clicked, each with the members
 * on its path to the Queen so the tree keeps its shape (#639). A member on a path that does not run
 * itself, or runs but is not below the scope, is context. The Queen is the tree's anchor and always
 * shown, so she is in neither set.
 */
export function selectHiveRunningWorkers(input: {
  readonly root: HiveSession
  readonly members: readonly HiveSession[]
  readonly scopeId: string
  readonly statusOf: HiveStatusOf
}) {
  const rootId = String(input.root.id)
  const byId = new Map(input.members.map((member) => [String(member.id), member]))
  const runningIds = new Set<string>()
  const pathIds = new Set<string>()
  for (const member of input.members) {
    const id = String(member.id)
    if (id === input.scopeId || !isHiveMemberRunning(member, input.statusOf(id))) continue
    const { path, belowScope } = pathToQueen(member, rootId, input.scopeId, byId)
    if (!belowScope) continue
    runningIds.add(id)
    for (const parentId of path) pathIds.add(parentId)
  }
  const contextIds = new Set([...pathIds].filter((id) => !runningIds.has(id)))
  return {
    runningIds,
    contextIds,
    members: input.members.filter((member) => {
      const id = String(member.id)
      return runningIds.has(id) || contextIds.has(id)
    }),
  } satisfies HiveRunningSelection
}
