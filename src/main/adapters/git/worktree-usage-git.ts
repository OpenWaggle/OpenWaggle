import { realPathOf } from './platform-files'
import { runGit } from './run-git'
import { changeOnlyInsideSubmodule, porcelainV2Entries } from './status-v2-entries'

const DECIMAL_RADIX = 10
/** A status that takes longer than this reports unknown, so one stuck worktree cannot stall the list. */
const STATUS_TIMEOUT_MS = 30_000

/**
 * Commits reachable from the worktree's HEAD that no remote-tracking ref has, i.e. work that only
 * this checkout's branch holds. Null when Git cannot tell.
 */
export async function countUnpublishedCommits(worktreePath: string) {
  // `--`: a file named HEAD at the top would make the name ambiguous, and the count fail.
  const result = await runGit(worktreePath, [
    ...['rev-list', '--count', 'HEAD', '--not', '--remotes', '--'],
  ])
  if (result.code !== 0) return null
  const count = Number.parseInt(result.stdout.trim(), DECIMAL_RADIX)
  return Number.isFinite(count) && count >= 0 ? count : null
}

/**
 * Changed, staged and untracked entries of the worktree's own, as `git status` lists them (an
 * untracked folder counts once). Ignored files are not counted, nor a submodule whose only change
 * is inside it: that work is the submodule's, which Settings > Worktrees names on its own (the
 * submodule check), as removal does. Null when Git cannot tell.
 */
export async function countUncommittedChanges(worktreePath: string) {
  /*
   * The page reads every worktree, including ones a Run is using; like every child it runs
   * without optional locks (gitChildEnvironment), so it takes no `index.lock`.
   * `--untracked-files=normal` overrides a `status.showUntrackedFiles=no` setting, which would
   * make new files look safe to delete.
   */
  const result = await runGit(
    worktreePath,
    ['status', '--porcelain=v2', '-z', '--untracked-files=normal'],
    { timeoutMs: STATUS_TIMEOUT_MS },
  )
  if (result.code !== 0) return null
  return porcelainV2Entries(result.stdout).filter(
    (entry) => changeOnlyInsideSubmodule(entry) === null,
  ).length
}

/** The checkout a folder belongs to, by its canonical top-level path; null outside Git. */
export async function checkoutTopLevel(folder: string) {
  const result = await runGit(folder, ['rev-parse', '--show-toplevel'])
  const topLevel = result.code === 0 ? result.stdout.trim() : ''
  if (!topLevel) return null
  try {
    return await realPathOf(topLevel)
  } catch {
    return topLevel
  }
}
