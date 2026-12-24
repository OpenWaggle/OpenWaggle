import { matchBy } from '@openwaggle/ts-match'
import type { WorktreeAttention } from '@shared/types/worktree-inventory'
import type { WorktreeRemovalBlocker } from '@shared/types/worktree-usage'

/*
 * Why a worktree was kept, as the Hive's worktree actions say it. Only those actions read it, so
 * it lives apart from the classification Settings > Worktrees runs: it loads with them, from the
 * Workspace handoff module (workspace-handoff-api.ts), not at startup.
 */

function counted(count: number, one: string, many: string) {
  return `${String(count)} ${count === 1 ? one : many}`
}

/** Why a worktree needs a decision before it can go, as a sentence an agent or person reads. */
export function worktreeAttentionReason(attention: WorktreeAttention) {
  return matchBy(attention, 'kind')
    .with('open-sessions', ({ count }) =>
      count === 1
        ? 'A Session that is not archived works in it.'
        : `${String(count)} Sessions that are not archived work in it.`,
    )
    .with(
      'uncommitted-changes',
      ({ count }) =>
        `It has ${counted(count, 'uncommitted change', 'uncommitted changes')}, which removal would lose.`,
    )
    .with(
      'unpublished-commits',
      ({ count }) =>
        `${counted(count, 'commit on its branch is', 'commits on its branch are')} on no remote.`,
    )
    .with('submodule-work', ({ message }) => message)
    .with(
      'cleanup-failed',
      () => 'Its Workspace cleanup failed; recover it in Settings > Worktrees.',
    )
    .with('locked', () => 'A person locked it with git worktree lock.')
    .with('unknown-state', () => 'Git could not report its changes or commits.')
    .with(
      'unmanaged',
      () => 'OpenWaggle did not create it, so nothing records what its ignored files are for.',
    )
    .with(
      'unrecorded',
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
