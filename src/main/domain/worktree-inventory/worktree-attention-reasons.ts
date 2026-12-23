import { match } from '@diegogbrisa/ts-match'
import type { WorktreeAttention } from '@shared/types/worktree-inventory'
import type { WorktreeRemovalBlocker } from '@shared/types/worktree-usage'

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
