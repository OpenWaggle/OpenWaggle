import { lstat, readdir } from 'node:fs/promises'
import path from 'node:path'
import { errorCode, isEnoent } from '@shared/utils/node-error'
import { mapWithConcurrency } from '../../utils/map-with-concurrency'
import { nulSeparatedEntries, streamGit } from './stream-git'
import { editedFlaggedFilesOfIndex } from './workspace-handoff-flagged-files'
import { submoduleGit } from './workspace-handoff-submodule-state'
import { submoduleUncommittedRefusal, worktreeFailure } from './worktree-failures'

/*
 * What keeps a worktree in one of its checked-out submodules. Removal forces Git past its refusal
 * of every worktree with a submodule only when each submodule has the one shape known to be safe
 * to delete (ADR 0060): anything else these checks find keeps the worktree, named.
 */

/** A submodule checked out in a worktree, at any depth. */
export interface CheckedOutSubmodule {
  /** Its path from the worktree's top, through the submodules it is in. */
  readonly path: string
  readonly folder: string
  readonly checkout: { readonly dirty: boolean; readonly gitDir: string }
  /** Whether its repository goes with the worktree. */
  readonly ownsRepository: boolean
  /**
   * Whether files in its index are marked skip-worktree or assume-unchanged: `unnamed` when one of
   * them has a name that is not UTF-8, which cannot be read back to compare it.
   */
  readonly marked: 'none' | 'some' | 'unnamed'
  /** The folders its index tracks files in, at every depth, from its top (`trackedFolders`). */
  readonly trackedFolders: readonly string[]
}

/** The mark `git ls-files -v` puts before a path: lowercase for assume-unchanged, `S` for skip. */
const MARKED = /^[a-zS]$/u
/** The mode of an index entry that names a submodule's commit. */
const GITLINK_MODE = '160000 '
/** A name that is not valid UTF-8 was read with this in place of its bytes. */
const UNREADABLE_NAME = '\uFFFD'
/** What `git ls-files -v` puts between an entry's mark and the rest of it. */
const MARK_LENGTH = 'H '.length

/** Adds the folders `entryPath` is in to `folders`, from the deepest up to one already there. */
function addFoldersOf(entryPath: string, folders: Set<string>) {
  let folder = path.posix.dirname(entryPath)
  while (folder !== '.' && !folders.has(folder)) {
    folders.add(folder)
    folder = path.posix.dirname(folder)
  }
}

/**
 * The submodule paths in a checkout's index, whether any file there is marked (`marked`), which
 * `git status` does not look at, and the folders it tracks files in (`trackedFolders`), a
 * submodule's own folder not among them. One process. An index that cannot be read throws: what
 * the checkout holds would go unchecked.
 */
export async function readSubmoduleIndex(folder: string) {
  const submodulePaths: string[] = []
  const folders = new Set<string>()
  let marked: CheckedOutSubmodule['marked'] = 'none'
  const entries = nulSeparatedEntries((entry) => {
    if (MARKED.test(entry.charAt(0)) && marked !== 'unnamed') {
      marked = entry.includes(UNREADABLE_NAME) ? 'unnamed' : 'some'
    }
    const entryPath = entry.slice(entry.indexOf('\t') + 1)
    addFoldersOf(entryPath, folders)
    if (entry.startsWith(GITLINK_MODE, MARK_LENGTH)) submodulePaths.push(entryPath)
  })
  const listed = await streamGit(folder, ['ls-files', '--stage', '-v', '-z'], (chunk) =>
    entries.push(chunk),
  )
  entries.end()
  if (listed.code !== 0) throw new Error(`Listing the submodules failed: ${listed.stderr.trim()}`)
  return { submodulePaths, marked, trackedFolders: [...folders] }
}

/**
 * What of its own the submodule's repository holds that no remote-tracking ref has, or null: a
 * stash, or a commit that a branch, a tag or only a reflog reaches. One process in the usual case;
 * a second tells a stash apart only when something was found.
 */
async function ownCommits(folder: string) {
  const git = (args: string[]) => submoduleGit(folder, args)
  const own = await git(['rev-list', '--all', '--reflog', '--max-count=1', '--not', '--remotes'])
  if (own.code === 0 && own.stdout.trim() === '') return null
  // A repository that cannot be read is kept, as one that holds something is.
  const stash = await git(['rev-parse', '--verify', '--quiet', 'refs/stash'])
  return stash.code === 0 ? 'stash' : 'commits'
}

function ownCommitsSentence(name: string, kind: 'stash' | 'commits') {
  return kind === 'stash'
    ? `Submodule ${name} has stashed changes. Apply or drop them, or force-remove to discard them.`
    : `Submodule ${name} has commits that are not on its remote. Push them, or force-remove to discard them.`
}

/**
 * Whether a repository has worktrees of its own (`git worktree add` in the submodule): Git keeps
 * each one's index, HEAD and submodule repositories under the repository's `worktrees` folder,
 * which is deleted with it, and nothing else reads them. A stale entry counts too. A folder that
 * cannot be read throws.
 */
async function hasWorktreesOfItsOwn(gitDir: string) {
  const entries = await readdir(path.join(gitDir, 'worktrees')).catch((error: unknown) => {
    if (isEnoent(error)) return []
    throw error
  })
  return entries.length > 0
}

/**
 * The first folder of a checkout that its ignore rules match whole and that holds a `.git`, a
 * folder or a file, as its path from the checkout; null when there is none. Git lists neither
 * such a repository nor what is in its folder, and deletes both with the worktree: a submodule
 * left behind by a checkout of a commit without it, whose folder the project ignores, keeps its
 * own commits and edits there. A repository deeper inside an ignored folder is not looked for:
 * ignored files are deleted (ADR 0060). Untracked folders are not listed: `git status` reports
 * them as uncommitted work.
 */
export async function ignoredRepository(folder: string) {
  // One entry per ignored folder, not its files: the list stays short, and one too long to read
  // fails, which keeps the worktree.
  const listed = await submoduleGit(folder, [
    ...['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory'],
  ])
  if (listed.code !== 0) throw new Error(`Listing the ignored folders failed: ${listed.stderr}`)
  const ignored = listed.stdout
    .split('\0')
    .filter((entry) => entry.endsWith('/'))
    .map((entry) => entry.slice(0, -1))
  const held = await Promise.all(
    ignored.map((name) =>
      lstat(path.join(folder, ...name.split('/'), '.git')).then(
        () => true,
        () => false,
      ),
    ),
  )
  return ignored.find((_name, index) => held[index]) ?? null
}

/** Folders whose `.git` is looked for at once in a checkout: a large index tracks thousands. */
const TRACKED_FOLDER_LOOKS = 16

/**
 * The first of `trackedFolders` of a checkout that holds a `.git`, a folder or a file, as its path
 * from the checkout; null when there is none. A repository left where the checkout now tracks
 * files, such as a submodule the project turned into plain files, reads clean in `git status`,
 * which lists the tracked files and nothing of the repository, and Git deletes it with the
 * worktree. A `.git` that cannot be looked for throws.
 */
export async function trackedRepository(folder: string, trackedFolders: readonly string[]) {
  const held = await mapWithConcurrency(trackedFolders, TRACKED_FOLDER_LOOKS, (name) =>
    lstat(path.join(folder, ...name.split('/'), '.git')).then(
      () => true,
      (error: unknown) => {
        if (isEnoent(error) || errorCode(error) === 'ENOTDIR') return false
        throw error
      },
    ),
  )
  return trackedFolders.find((_name, index) => held[index]) ?? null
}

/** Why a folder that holds a repository keeps the worktree; `name` is from its top. */
export function trackedRepositoryRefusal(name: string) {
  return worktreeFailure(
    'dirty-worktree',
    `Folder ${name} holds a Git repository of its own. Move it out of the worktree, or force-remove to discard it.`,
  )
}

/**
 * Whether a submodule's folder with no checkout Git can read holds anything. Git makes it empty
 * for a submodule that is not checked out; a file put there, or a repository Git cannot open, is
 * listed by nothing, and Git deletes it with the worktree. A folder that is not there holds
 * nothing; one that cannot be read, or a file in its place, is taken to hold something.
 */
export async function folderHoldsSomething(folder: string) {
  try {
    return (await readdir(folder)).length > 0
  } catch (error) {
    return !isEnoent(error)
  }
}

/** Why a submodule's folder that holds something with no checkout Git can read keeps the worktree. */
export function heldFolderRefusal(name: string) {
  return worktreeFailure(
    'dirty-worktree',
    `The folder of submodule ${name} holds files, but no checkout Git can read. Move them out, or force-remove to discard them.`,
  )
}

/** Why an ignored folder that holds a repository keeps the worktree; `name` is from its top. */
export function ignoredRepositoryRefusal(name: string) {
  return worktreeFailure(
    'dirty-worktree',
    `Ignored folder ${name} holds a Git repository of its own. Move it out of the worktree, or force-remove to discard it.`,
  )
}

/**
 * What Git keeps in a checkout's own Git directory while an operation waits for the person, and
 * how a sentence names that operation. Its state is deleted with the worktree, and a rebase
 * stopped at a commit or a bisect leaves `git status` clean.
 */
const OPERATIONS = [
  ['rebase-merge', 'a rebase'],
  ['rebase-apply', 'a rebase or git am'],
  ['MERGE_HEAD', 'a merge'],
  ['CHERRY_PICK_HEAD', 'a cherry-pick'],
  ['REVERT_HEAD', 'a revert'],
  ['sequencer', 'a cherry-pick or revert'],
  ['BISECT_START', 'a bisect'],
] as const

/** The operation the checkout whose Git directory is `gitDir` is in the middle of, or null. */
async function operationInProgress(gitDir: string) {
  const found = await Promise.all(
    OPERATIONS.map(([entry]) =>
      lstat(path.join(gitDir, entry)).then(
        () => true,
        () => false,
      ),
    ),
  )
  return OPERATIONS.find((_operation, index) => found[index])?.[1] ?? null
}

/** Whether a marked file of the submodule is on disk and is not what its index holds. */
async function hasMarkedEdits(submodule: CheckedOutSubmodule) {
  if (submodule.marked === 'none') return false
  if (submodule.marked === 'unnamed') return true
  return (await editedFlaggedFilesOfIndex(submodule.folder)).length > 0
}

/**
 * Why a checked-out submodule keeps the worktree, or null: uncommitted work in it, an operation
 * such as a rebase it is in the middle of, a file marked
 * skip-worktree or assume-unchanged that is on disk and is not what its index holds (one a sparse
 * checkout left off the disk holds nothing), an ignored or tracked folder in it that holds a repository, or, in a repository deleted with the worktree, commits
 * only it holds or worktrees of its own. Throws when something cannot be read.
 */
export async function checkedOutSubmoduleRefusal(submodule: CheckedOutSubmodule) {
  const name = path.posix.normalize(submodule.path)
  if (submodule.checkout.dirty) return submoduleUncommittedRefusal(name)
  const operation = await operationInProgress(submodule.checkout.gitDir)
  if (operation !== null) {
    return worktreeFailure(
      'dirty-worktree',
      `Submodule ${name} is in the middle of ${operation}. Finish or abort it, or force-remove to discard it.`,
    )
  }
  if (await hasMarkedEdits(submodule)) {
    return worktreeFailure(
      'dirty-worktree',
      `Submodule ${name} has changes in files Git is told not to look at (skip-worktree or assume-unchanged). Clear the mark and commit them, or force-remove to discard them.`,
    )
  }
  const ignored = await ignoredRepository(submodule.folder)
  if (ignored !== null) return ignoredRepositoryRefusal(`${name}/${ignored}`)
  const tracked = await trackedRepository(submodule.folder, submodule.trackedFolders)
  if (tracked !== null) return trackedRepositoryRefusal(`${name}/${tracked}`)
  if (!submodule.ownsRepository) return null
  const own = await ownCommits(submodule.folder)
  if (own) return worktreeFailure('dirty-worktree', ownCommitsSentence(name, own))
  if (await hasWorktreesOfItsOwn(submodule.checkout.gitDir)) {
    return worktreeFailure(
      'dirty-worktree',
      `Submodule ${name} has worktrees of its own. Remove them, or force-remove to discard them.`,
    )
  }
  return null
}
