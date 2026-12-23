import { match } from '@diegogbrisa/ts-match'
import type {
  WorktreeAttention,
  WorktreeInventoryGroup,
  WorktreeInventorySession,
} from '@shared/types/worktree-inventory'
import type { WorktreeRemovalBlocker } from '@shared/types/worktree-usage'

/** What the inventory knows about one worktree before it is classified. */
export interface WorktreeFacts {
  /** This profile records it as a managed Workspace. */
  readonly managed: boolean
  /** It lives in OpenWaggle's managed worktree folder, which other profiles share. */
  readonly underManagedRoot: boolean
  readonly locked: boolean
  readonly sessions: readonly WorktreeInventorySession[]
  readonly blockers: readonly WorktreeRemovalBlocker[]
  readonly uncommittedChangeCount: number | null
  readonly unpublishedCommitCount: number | null
  /** Why removal would refuse it for work in a submodule, as Remove says it; null when it would not. */
  readonly submoduleRefusal: string | null
  readonly cleanupFailed: boolean
}

/** Sessions that are not archived and have no Run: archiving them is all removal needs from them. */
function openSessions(facts: WorktreeFacts) {
  return facts.sessions.filter((session) => !session.archived && !session.running)
}

/**
 * In use: something other than open, idle Sessions stops removal, such as a Run, a terminal, a
 * Project Action, the open project or the running app.
 */
export function worktreeInUse(facts: Pick<WorktreeFacts, 'sessions' | 'blockers'>) {
  return (
    facts.sessions.some((session) => session.running) ||
    facts.blockers.some((blocker) => blocker.kind !== 'session')
  )
}

/**
 * The latest Archive time when every Session working in the worktree is archived and idle; null
 * when one is not, none is recorded, or no Session works in it.
 */
export function worktreeArchivedAt(sessions: readonly WorktreeInventorySession[]) {
  if (sessions.length === 0) return null
  let latest = 0
  for (const session of sessions) {
    if (!session.archived || session.running || session.archivedAt === null) return null
    latest = Math.max(latest, session.archivedAt)
  }
  return latest
}

export function worktreeAttention(facts: WorktreeFacts) {
  const attention: WorktreeAttention[] = []
  const open = openSessions(facts).length
  if (open > 0) attention.push({ kind: 'open-sessions', count: open })
  if (facts.cleanupFailed) attention.push({ kind: 'cleanup-failed' })
  if (facts.uncommittedChangeCount === null || facts.unpublishedCommitCount === null) {
    attention.push({ kind: 'unknown-state' })
  }
  if (facts.uncommittedChangeCount !== null && facts.uncommittedChangeCount > 0) {
    attention.push({ kind: 'uncommitted-changes', count: facts.uncommittedChangeCount })
  }
  if (facts.unpublishedCommitCount !== null && facts.unpublishedCommitCount > 0) {
    attention.push({ kind: 'unpublished-commits', count: facts.unpublishedCommitCount })
  }
  if (facts.submoduleRefusal !== null) {
    attention.push({ kind: 'submodule-work', message: facts.submoduleRefusal })
  }
  if (facts.locked) attention.push({ kind: 'locked' })
  /*
   * Removing it deletes its ignored files too, which nothing here can bring back. One in the
   * managed folder that this profile does not record belongs to another profile, whose
   * Sessions, Runs and terminals this Host cannot see.
   */
  if (!facts.managed) attention.push({ kind: facts.underManagedRoot ? 'unrecorded' : 'unmanaged' })
  return attention
}

/**
 * Safe to remove, Needs a decision, or In use (ADR 0060). A worktree that open Sessions work in
 * is In use, not a decision: it is current work, which Archive & remove can still end.
 */
export function classifyWorktree(facts: WorktreeFacts) {
  const attention = worktreeAttention(facts)
  if (worktreeInUse(facts) || openSessions(facts).length > 0) {
    return { group: 'in-use', attention } satisfies {
      readonly group: WorktreeInventoryGroup
      readonly attention: readonly WorktreeAttention[]
    }
  }
  return { group: attention.length === 0 ? 'safe' : 'decide', attention } satisfies {
    readonly group: WorktreeInventoryGroup
    readonly attention: readonly WorktreeAttention[]
  }
}

function counted(count: number, one: string, many: string) {
  return `${String(count)} ${count === 1 ? one : many}`
}

/** Why a worktree needs a decision before it can go, as a sentence an agent or person reads. */
export function worktreeAttentionReason(attention: WorktreeAttention) {
  return match(attention)
    .with({ kind: 'open-sessions' }, ({ count }) =>
      count === 1
        ? 'A Session that is not archived works in it.'
        : `${String(count)} Sessions that are not archived work in it.`,
    )
    .with(
      { kind: 'uncommitted-changes' },
      ({ count }) =>
        `It has ${counted(count, 'uncommitted change', 'uncommitted changes')}, which removal would lose.`,
    )
    .with(
      { kind: 'unpublished-commits' },
      ({ count }) =>
        `${counted(count, 'commit on its branch is', 'commits on its branch are')} on no remote.`,
    )
    .with({ kind: 'submodule-work' }, ({ message }) => message)
    .with(
      { kind: 'cleanup-failed' },
      () => 'Its Workspace cleanup failed; recover it in Settings > Worktrees.',
    )
    .with({ kind: 'locked' }, () => 'A person locked it with git worktree lock.')
    .with({ kind: 'unknown-state' }, () => 'Git could not report its changes or commits.')
    .with(
      { kind: 'unmanaged' },
      () => 'OpenWaggle did not create it, so nothing records what its ignored files are for.',
    )
    .with(
      { kind: 'unrecorded' },
      () =>
        "It is in OpenWaggle's worktree folder, but this profile has no record of it: another profile may use it.",
    )
    .exhaustive()
}

/** The blockers and attention reasons of one worktree, blockers first, without repeats. */
export function worktreeReasons(entry: {
  readonly blockers: readonly WorktreeRemovalBlocker[]
  readonly attention: readonly WorktreeAttention[]
}) {
  return [
    ...new Set([
      ...entry.blockers.map((blocker) => blocker.message),
      ...entry.attention.map(worktreeAttentionReason),
    ]),
  ]
}
