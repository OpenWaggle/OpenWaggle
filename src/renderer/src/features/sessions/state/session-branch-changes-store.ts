import type { SessionBranchId, SessionId } from '@shared/types/brand'
import type { SessionBranch, SessionTree } from '@shared/types/session'
import { create } from 'zustand'

/** A rename shown before the Host has it; a later rename of the same branch replaces it. */
interface PendingBranchRename {
  readonly token: number
  readonly name: string
}

/** A collapse or expand of a Session's branch rows shown before the Host has it. */
interface PendingBranchesCollapse {
  readonly token: number
  readonly collapsed: boolean
}

export interface SessionBranchChanges {
  /** Branches being archived, by `branchKey`, each with how many archives of it still run. */
  readonly archives: ReadonlyMap<string, number>
  /** The latest rename of each branch, by `branchKey`. */
  readonly renames: ReadonlyMap<string, PendingBranchRename>
  /** The latest collapse or expand of each Session's branch rows, by Session id. */
  readonly collapses: ReadonlyMap<string, PendingBranchesCollapse>
}

/**
 * Conversation branches the person archived, renamed, collapsed or expanded whose change the Host
 * has not settled. Lists apply them where branches are drawn, never into the catalog or the tree,
 * so a read that lands before the Host commits cannot bring the old state back, and a refused
 * change only has to stop being applied. Each ends once the lists were read again after the Host
 * answered, so they then show what the Host has.
 */
export const useSessionBranchChangesStore = create<SessionBranchChanges>(() => ({
  archives: new Map(),
  renames: new Map(),
  collapses: new Map(),
}))

let nextToken = 1

function takeToken() {
  const token = nextToken
  nextToken += 1
  return token
}

function branchKey(sessionId: SessionId | string, branchId: SessionBranchId | string) {
  return `${String(sessionId)}\n${String(branchId)}`
}

/** Runs `end` once, however many times the returned function is called. */
function once(end: () => void) {
  let ended = false
  return () => {
    if (ended) return
    ended = true
    end()
  }
}

function countArchive(key: string, change: number) {
  useSessionBranchChangesStore.setState(({ archives }) => {
    const next = new Map(archives)
    const count = (next.get(key) ?? 0) + change
    if (count > 0) next.set(key, count)
    else next.delete(key)
    return { archives: next }
  })
}

/** Takes a branch out of the lists. Returns the function that ends it, once lists are current. */
export function beginBranchArchive(sessionId: SessionId, branchId: SessionBranchId) {
  const key = branchKey(sessionId, branchId)
  countArchive(key, 1)
  return once(() => countArchive(key, -1))
}

interface LatestField<V extends { readonly token: number }> {
  readonly read: (state: SessionBranchChanges) => ReadonlyMap<string, V>
  readonly write: (next: ReadonlyMap<string, V>) => Partial<SessionBranchChanges>
}

const RENAMES: LatestField<PendingBranchRename> = {
  read: (state) => state.renames,
  write: (renames) => ({ renames }),
}

const COLLAPSES: LatestField<PendingBranchesCollapse> = {
  read: (state) => state.collapses,
  write: (collapses) => ({ collapses }),
}

/**
 * A pending change kept under `key` until the function returned ends it. A later change under the
 * same key replaces it, and ending the earlier one then leaves the later one showing.
 */
function beginLatest<V extends { readonly token: number }>(
  field: LatestField<V>,
  key: string,
  value: (token: number) => V,
) {
  const token = takeToken()
  useSessionBranchChangesStore.setState((state) =>
    field.write(new Map(field.read(state)).set(key, value(token))),
  )
  return once(() =>
    useSessionBranchChangesStore.setState((state) => {
      if (field.read(state).get(key)?.token !== token) return state
      const next = new Map(field.read(state))
      next.delete(key)
      return field.write(next)
    }),
  )
}

/** Shows a branch's new name. Returns the function that ends it, once lists are current. */
export function beginBranchRename(sessionId: SessionId, branchId: SessionBranchId, name: string) {
  return beginLatest(RENAMES, branchKey(sessionId, branchId), (token) => ({ token, name }))
}

/** Collapses or expands a Session's branch rows. Returns the function that ends it. */
export function beginBranchesCollapse(sessionId: SessionId, collapsed: boolean) {
  return beginLatest(COLLAPSES, String(sessionId), (token) => ({ token, collapsed }))
}

function hasChanges(changes: SessionBranchChanges) {
  return changes.archives.size > 0 || changes.renames.size > 0
}

/** A Session's branches as the person left them: archived and renamed ones as they made them. */
export function withPendingBranchChanges(
  sessionId: SessionId | string,
  branches: readonly SessionBranch[],
  changes: SessionBranchChanges,
) {
  if (!hasChanges(changes)) return branches
  let changed = false
  const next = branches.map((branch) => {
    const key = branchKey(sessionId, branch.id)
    const archived = changes.archives.has(key) && branch.archived !== true
    const rename = changes.renames.get(key)
    const renamed = rename !== undefined && rename.name !== branch.name
    if (!archived && !renamed) return branch
    changed = true
    return {
      ...branch,
      ...(archived ? { archived: true } : {}),
      ...(renamed ? { name: rename.name } : {}),
    }
  })
  return changed ? next : branches
}

/** A tree with its branches as the person left them: the same tree when nothing is pending. */
export function treeWithPendingBranchChanges(tree: SessionTree, changes: SessionBranchChanges) {
  const branches = withPendingBranchChanges(tree.session.id, tree.branches, changes)
  return branches === tree.branches ? tree : { ...tree, branches }
}

/** Whether a Session's branch rows show collapsed: the pending choice, else the Host's. */
export function pendingBranchesCollapsed(
  sessionId: SessionId | string,
  hostCollapsed: boolean,
  changes: SessionBranchChanges,
) {
  return changes.collapses.get(String(sessionId))?.collapsed ?? hostCollapsed
}
