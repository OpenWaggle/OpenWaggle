import type { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { create } from 'zustand'

/** Sessions being archived or deleted, each with how many removals of it are still running. */
type SessionRemovals = ReadonlyMap<string, number>

/** What a removal does to the Session: archiving keeps it in the archive, deleting ends it. */
export type SessionRemovalKind = 'archive' | 'delete'

interface SessionRemovalState {
  /** Every removal still running, archives and deletions alike. */
  readonly removals: SessionRemovals
  /** The removals among `removals` that archive. */
  readonly archives: SessionRemovals
  /** Archived Sessions being restored, each with how many restores of it are still running. */
  readonly restores: SessionRemovals
}

/**
 * Sessions the person archived, deleted or restored whose change the Host has not finished. Lists
 * show the change from the click on. They show it where rows are drawn, not in the catalog or the
 * query caches, so a read that lands before the Host commits cannot undo it, and a refused change
 * only has to stop being shown.
 */
export const useSessionRemovalStore = create<SessionRemovalState>(() => ({
  removals: new Map(),
  archives: new Map(),
  restores: new Map(),
}))

function counted(counts: SessionRemovals, sessionIds: readonly SessionId[], change: number) {
  const next = new Map(counts)
  for (const sessionId of sessionIds) {
    const count = (next.get(String(sessionId)) ?? 0) + change
    if (count > 0) next.set(String(sessionId), count)
    else next.delete(String(sessionId))
  }
  return next
}

/** Counts a change in, and returns the function that counts it out, once and only once. */
function beginCounted(
  fields: readonly (keyof SessionRemovalState)[],
  sessionIds: readonly SessionId[],
) {
  const count = (change: number) =>
    useSessionRemovalStore.setState((state) => {
      const next: { -readonly [K in keyof SessionRemovalState]?: SessionRemovals } = {}
      for (const field of fields) next[field] = counted(state[field], sessionIds, change)
      return next
    })
  count(1)
  let ended = false
  return () => {
    if (ended) return
    ended = true
    count(-1)
  }
}

/**
 * Hides a Session, with the Workers under it that this window knows, from the lists. Returns the
 * function that ends it, once lists are current. A list that keeps archived Sessions, as the Hive
 * panel does, shows an archived one as archived instead of hiding it.
 */
export function beginSessionRemoval(
  sessionIds: readonly SessionId[],
  kind: SessionRemovalKind = 'delete',
) {
  return beginCounted(kind === 'archive' ? ['removals', 'archives'] : ['removals'], sessionIds)
}

/**
 * Shows archived Sessions as restored. Returns the function that ends it, once the lists that show
 * them were read again.
 */
export function beginSessionRestore(sessionIds: readonly SessionId[]) {
  return beginCounted(['restores'], sessionIds)
}

/** The lineage fields a removal follows, in a Session summary or a Hive member. */
interface RemovableSession {
  readonly id: SessionId
  readonly lineage?: {
    readonly parentSessionId?: SessionId | null
    readonly hiveRootSessionId?: SessionId | null
    readonly historical?: boolean
  }
}

/** The removed Session that takes this one along: itself, or the Session it works for. */
function removedOwner(
  session: RemovableSession,
  removals: SessionRemovals,
  byId: ReadonlyMap<string, RemovableSession>,
) {
  const visited = new Set<string>()
  let current: RemovableSession | undefined = session
  while (current && !visited.has(String(current.id))) {
    visited.add(String(current.id))
    if (removals.has(String(current.id))) return String(current.id)
    // Ancestry from the retired task runner is for navigation: a removal does not follow it.
    const lineage: RemovableSession['lineage'] =
      current.lineage?.historical === true ? undefined : current.lineage
    const root: SessionId | null | undefined = lineage?.hiveRootSessionId
    if (root && removals.has(String(root))) return String(root)
    const parent: SessionId | null | undefined = lineage?.parentSessionId
    if (parent && removals.has(String(parent))) return String(parent)
    current = parent ? byId.get(String(parent)) : undefined
  }
  return null
}

type PendingSessionChange = SessionRemovalKind | 'restore'

function pendingChange(
  session: RemovableSession,
  state: SessionRemovalState,
  byId: ReadonlyMap<string, RemovableSession>,
) {
  const owner = removedOwner(session, state.removals, byId)
  if (owner === null) {
    return state.restores.has(String(session.id)) ? ('restore' as const) : null
  }
  const deleting = (state.removals.get(owner) ?? 0) > (state.archives.get(owner) ?? 0)
  return deleting ? ('delete' as const) : ('archive' as const)
}

/**
 * What the person's pending changes make of each Session: `delete` when it or the Session it works
 * for is being deleted, `archive` when archived, `restore` when it is being restored. A deletion
 * wins over an archive of the same Session, and either over a restore.
 */
export function pendingSessionChanges(
  sessions: readonly RemovableSession[],
  state: SessionRemovalState,
) {
  const changes = new Map<string, PendingSessionChange>()
  if (state.removals.size === 0 && state.restores.size === 0) return changes
  const byId = new Map(sessions.map((session) => [String(session.id), session]))
  for (const session of sessions) {
    const change = pendingChange(session, state, byId)
    if (change !== null) changes.set(String(session.id), change)
  }
  return changes
}

/** The Sessions with no removal running: the same list when there is none. */
export function withoutRemovedSessions(
  sessions: readonly SessionSummary[],
  removals: SessionRemovals,
) {
  if (removals.size === 0) return sessions
  const byId = new Map<string, RemovableSession>(
    sessions.map((session) => [String(session.id), session]),
  )
  return sessions.filter((session) => removedOwner(session, removals, byId) === null)
}
