/**
 * The Git facts a Parallel Waggle group reads from a project and from its members' worktrees
 * (ADR 0100): the base the Attempts start from, what a worktree changed against it, a snapshot of a
 * worktree anchored under a hidden ref, and the diff of a snapshot. Plain async functions that
 * answer `null` when a folder is not measurable (no Git, no commit, a missing folder); the shape
 * is `ParallelWaggleWorkspacesShape` in `src/main/ports/parallel-waggle-workspaces.ts`.
 */
import { TIME_UNIT } from '@shared/constants/time'
import type { ParallelWaggleDiffStats } from '@shared/types/parallel-waggle'
import { PINNED_DIFF_OPTIONS } from '@shared/utils/git-patch-paths'
import { parallelWaggleSnapshotRef } from '@shared/utils/turn-checkpoint-ref'
import type { ParallelWaggleDiffRead } from '../../ports/parallel-waggle-workspaces'
import { runGit } from './run-git'
import { streamGit } from './stream-git'
import { loadWorkspaceHandoff } from './workspace-handoff-module'

/** A diff of a big snapshot is read in one go; past this it is not worth waiting for. */
const DIFF_READ_TIMEOUT_MS = TIME_UNIT.ONE_MINUTE_MS
const SNAPSHOT_MESSAGE = 'openwaggle-parallel-waggle-snapshot'
const SNAPSHOT_OPERATION = 'Snapshotting a Parallel Waggle worktree'
/** A numstat record: added lines, removed lines (both `-` for a binary file), then the path. */
const NUMSTAT_RECORD = /^(?<added>\d+|-)\t(?<removed>\d+|-)\t/u

/** The tree of a commit, or null when `commit` names none. */
async function treeOfCommit(workingPath: string, commit: string) {
  const result = await runGit(workingPath, ['rev-parse', '--verify', '--quiet', `${commit}^{tree}`])
  if (result.code !== 0) return null
  const tree = result.stdout.trim()
  return tree === '' ? null : tree
}

/** The commit HEAD names and the branch it is on (null when detached); null without a commit. */
export async function resolveParallelWaggleBase(projectPath: string) {
  const head = await runGit(projectPath, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])
  const commit = head.stdout.trim()
  if (head.code !== 0 || commit === '') return null
  const branch = await runGit(projectPath, ['symbolic-ref', '--short', '--quiet', 'HEAD'])
  const ref = branch.code === 0 ? branch.stdout.trim() : ''
  return { ref: ref === '' ? null : ref, commit }
}

/** Sums a `diff --numstat -z --no-renames` output: a binary file counts as a file with no lines. */
function numstatTotals(stdout: string) {
  let additions = 0
  let deletions = 0
  let files = 0
  for (const record of stdout.split('\0')) {
    const counts = NUMSTAT_RECORD.exec(record)?.groups
    if (counts === undefined) continue
    files += 1
    additions += Number(counts.added) || 0
    deletions += Number(counts.removed) || 0
  }
  const stats: ParallelWaggleDiffStats = { additions, deletions, files }
  return stats
}

/**
 * Everything `workingPath` changed against `baseCommit`: committed, staged, unstaged and untracked
 * (not ignored) files. It reads the files through a copy of the index, so the real index is not
 * written. Null when it cannot be measured.
 */
export async function parallelWaggleDiffStats(input: {
  readonly workingPath: string
  readonly baseCommit: string
}) {
  try {
    const baseTree = await treeOfCommit(input.workingPath, input.baseCommit)
    if (baseTree === null) return null
    const { workspaceTrees } = await loadWorkspaceHandoff()
    const { worktreeTree } = await workspaceTrees(input.workingPath)
    const numstat = await runGit(input.workingPath, [
      ...['diff', '--numstat', '-z', '--no-renames', '--no-ext-diff', '--no-textconv'],
      ...[baseTree, worktreeTree, '--'],
    ])
    return numstat.code === 0 ? numstatTotals(numstat.stdout) : null
  } catch {
    return null
  }
}

/**
 * Commits the files of `workingPath` (untracked ones too) on top of `baseCommit` and anchors the
 * commit under the Session's hidden ref, which a second call overwrites. The objects stay
 * reachable through that ref after the worktree is removed. Null when it cannot be taken.
 */
export async function snapshotParallelWaggleWorkspace(input: {
  readonly workingPath: string
  readonly sessionId: string
  readonly baseCommit: string
}) {
  try {
    const baseTree = await treeOfCommit(input.workingPath, input.baseCommit)
    if (baseTree === null) return null
    const { snapshotCommit, workspaceTrees } = await loadWorkspaceHandoff()
    const { worktreeTree } = await workspaceTrees(input.workingPath)
    const commit = await snapshotCommit({
      workingPath: input.workingPath,
      tree: worktreeTree,
      parents: [input.baseCommit],
      message: SNAPSHOT_MESSAGE,
      operation: SNAPSHOT_OPERATION,
    })
    const ref = parallelWaggleSnapshotRef(input.sessionId)
    const anchored = await runGit(input.workingPath, ['update-ref', ref, commit])
    if (anchored.code !== 0) return null
    return { ref, commit, hasChanges: worktreeTree !== baseTree }
  } catch {
    return null
  }
}

/**
 * The unified diff from `baseCommit` to a snapshot. Its output is read as it arrives and Git is
 * stopped once it passes `maxChars`, so a huge diff is never held whole: `too-large`. Null when
 * Git fails.
 */
export async function readParallelWaggleDiff(input: {
  readonly projectPath: string
  readonly baseCommit: string
  readonly snapshotCommit: string
  readonly maxChars: number
}) {
  const decoder = new TextDecoder('utf-8')
  const stop = new AbortController()
  const parts: string[] = []
  let length = 0
  let tooLarge = false
  const take = (text: string) => {
    if (tooLarge || text === '') return
    parts.push(text)
    length += text.length
    if (length <= input.maxChars) return
    tooLarge = true
    stop.abort()
  }
  const result = await streamGit(
    input.projectPath,
    [
      ...['diff', ...PINNED_DIFF_OPTIONS],
      ...['--no-textconv', input.baseCommit, input.snapshotCommit, '--'],
    ],
    (chunk) => take(decoder.decode(chunk, { stream: true })),
    { timeoutMs: DIFF_READ_TIMEOUT_MS, signal: stop.signal },
  )
  take(decoder.decode())
  if (tooLarge) {
    const refused: ParallelWaggleDiffRead = { status: 'too-large' }
    return refused
  }
  if (result.code !== 0) return null
  const read: ParallelWaggleDiffRead = { status: 'read', text: parts.join('') }
  return read
}
