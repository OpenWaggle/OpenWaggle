import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { runGit } from './run-git'
import { planHiddenEdits } from './workspace-handoff-hidden-edits'
import { applyWorkspaceHandoffSeed } from './workspace-handoff-snapshot'
import { indexedSubmodulePaths } from './workspace-handoff-submodule-state'
import { type TreeChange, treeChanges } from './workspace-handoff-tree-files'
import { worktreeFailure } from './worktree-failures'
import { asWorktreeMutation } from './worktree-git'
import { removeNewWorktree } from './worktree-lfs-bytes'

/*
 * A Session's worktree that is born with a handoff waiting for it is made first, and the handoff
 * is applied to it next. When the apply was refused, the worktree stayed: registered, on the
 * branch made for it, and holding whatever the apply could not take back. The next send found
 * it there and began from that.
 *
 * The worktree is removed again instead, with the branch the birth made, so the next send makes
 * a new one. Only while it holds nothing but what the handoff wrote: it is still at the commit
 * it was made at, no submodule's folder in it holds anything, and every path Git reads as changed
 * there is a file the handoff writes. Anything else may be someone's, and the worktree is kept and
 * the refusal says why.
 */

export interface NewWorktreeForHandoff {
  readonly projectPath: string
  readonly worktreePath: string
  readonly branch: string
  /** `git worktree add` made the branch: it was not there before the birth. */
  readonly createdBranch: boolean
  readonly sourceHead: string
  readonly snapshotRef: string
}

/** Whether the repository has the branch, read before a birth that may make it. */
export async function hasBranch(projectPath: string, branch: string) {
  const found = await runGit(projectPath, [
    'show-ref',
    '--verify',
    '--quiet',
    `refs/heads/${branch}`,
  ])
  return found.code === 0
}

async function commitOf(worktreePath: string) {
  const head = await runGit(worktreePath, ['rev-parse', '--verify', '--quiet', 'HEAD'])
  return head.code === 0 ? head.stdout.trim() : null
}

/** `text` as a sentence of its own. */
function sentence(text: string) {
  const trimmed = text.trim()
  return /[.!?]$/u.test(trimmed) ? trimmed : `${trimmed}.`
}

const STATUS_PREFIX_LENGTH = 'XY '.length
const GITLINK_MODE = '160000'

/** The paths Git reads as changed or new in the worktree, a folder without its closing slash. */
async function changedPaths(worktreePath: string) {
  const status = await runGit(worktreePath, [
    ...['status', '--porcelain=v1', '-z', '--untracked-files=all'],
    ...['--no-renames', '--ignore-submodules=none'],
  ])
  if (status.code !== 0) throw new Error(status.stderr.trim() || 'Git could not read it.')
  return status.stdout
    .split('\0')
    .filter((entry) => entry !== '')
    .map((entry) => entry.slice(STATUS_PREFIX_LENGTH).replace(/\/$/u, ''))
}

/** Every file the handoff writes in a worktree made at `madeAt`. A submodule is none of them. */
async function filesOfHandoff(born: NewWorktreeForHandoff, madeAt: string) {
  const { projectPath, worktreePath, snapshotRef } = born
  const [staged, files, hidden] = await Promise.all([
    treeChanges(projectPath, madeAt, `${snapshotRef}^`),
    treeChanges(projectPath, madeAt, snapshotRef),
    planHiddenEdits({ projectPath, workingPath: worktreePath, snapshotRef }),
  ])
  return new Set([
    ...[...staged, ...files].filter(isFileChange).map((change) => change.path),
    ...hidden.map((edit) => edit.path),
  ])
}

function isFileChange(change: TreeChange) {
  return change.oldMode !== GITLINK_MODE && change.newMode !== GITLINK_MODE
}

/**
 * The first submodule folder of the worktree that holds anything. Git does not list what is in
 * the folder of a submodule that is not checked out, and what is in one that is checked out
 * cannot be told from a person's work by its path.
 */
async function submoduleThatHoldsFiles(worktreePath: string) {
  const folders = await indexedSubmodulePaths(worktreePath)
  const held = await Promise.all(
    folders.map(async (folder) => {
      const entries = await readdir(path.join(worktreePath, folder)).catch(() => [])
      return entries.length > 0
    }),
  )
  return folders.find((_folder, index) => held[index])
}

/** Why the worktree holds more than the handoff wrote, or null when it does not. */
async function whatElseItHolds(born: NewWorktreeForHandoff, madeAt: string | null) {
  const now = await commitOf(born.worktreePath)
  if (madeAt === null || now !== madeAt) return 'It is no longer at the commit it was made at.'
  const submodule = await submoduleThatHoldsFiles(born.worktreePath)
  if (submodule !== undefined) return `The folder of its submodule "${submodule}" is not empty.`
  const [changed, written] = await Promise.all([
    changedPaths(born.worktreePath),
    filesOfHandoff(born, madeAt),
  ])
  const foreign = changed.find((name) => !written.has(name))
  return foreign === undefined ? null : `It holds "${foreign}", which the handoff did not bring.`
}

/** Removes the worktree again, under the repository's mutation lock. Answers why not, or null. */
async function removeAgain(born: NewWorktreeForHandoff, madeAt: string | null) {
  const removed = await asWorktreeMutation([born.projectPath], async () => {
    const kept =
      (await whatElseItHolds(born, madeAt).catch((error: unknown) =>
        sentence(error instanceof Error ? error.message : String(error)),
      )) ?? (await removeNewWorktree(born))
    return kept === null
      ? { ok: true, message: 'Worktree removed.', path: born.worktreePath }
      : worktreeFailure('unknown', kept)
  })
  return removed.ok ? null : sentence(removed.message)
}

/**
 * Applies the handoff that waits for a worktree the birth has just made. A refusal is thrown
 * with what became of the worktree: removed again, with the branch the birth made, or kept and
 * why.
 */
export async function applyHandoffToNewWorktree(born: NewWorktreeForHandoff) {
  const madeAt = await commitOf(born.worktreePath)
  try {
    await applyWorkspaceHandoffSeed({
      projectPath: born.projectPath,
      workingPath: born.worktreePath,
      sourceHead: born.sourceHead,
      snapshotRef: born.snapshotRef,
    })
  } catch (refusal) {
    const kept = await removeAgain(born, madeAt)
    const then =
      kept === null
        ? 'The new worktree was removed again, so the next send starts from a new one.'
        : `The new worktree at ${born.worktreePath} was kept: ${kept}`
    const why = sentence(refusal instanceof Error ? refusal.message : String(refusal))
    throw new Error(`${why} ${then}`, { cause: refusal })
  }
}
