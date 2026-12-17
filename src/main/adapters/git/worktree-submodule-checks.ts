import { platformPath, platformPathFor } from '../../platform/platform-services'
import { realPathOf } from './platform-files'
import { mapWithConcurrency } from '../../utils/map-with-concurrency'
import { nulSeparatedEntries, streamGit } from './stream-git'
import { runGit } from './run-git'
import { editedFlaggedFilesOfIndex } from './workspace-handoff-flagged-files'
import { isOsLitter } from './os-litter'
import { readableName, UNREADABLE_NAME } from './unreadable-name'
import { ownRepositoryRefusal } from './worktree-submodule-own-commits'
import { submoduleUncommittedRefusal, worktreeFailure } from './worktree-failures'
import { isNotFound, failureCode, withFileSystem } from '../../platform/platform-file-errors'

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
/** What `git ls-files -v` puts between an entry's mark and the rest of it. */
const MARK_LENGTH = 'H '.length

/** Adds the folders `entryPath` is in to `folders`, from the deepest up to one already there. */
function addFoldersOf(entryPath: string, folders: Set<string>) {
  let folder = platformPathFor('posix').dirname(entryPath)
  while (folder !== '.' && !folders.has(folder)) {
    folders.add(folder)
    folder = platformPathFor('posix').dirname(folder)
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
  const unreadable: string[] = []
  const folders = new Set<string>()
  let marked: CheckedOutSubmodule['marked'] = 'none'
  const entries = nulSeparatedEntries((entry) => {
    if (MARKED.test(entry.charAt(0)) && marked !== 'unnamed') {
      marked = entry.includes(UNREADABLE_NAME) ? 'unnamed' : 'some'
    }
    const entryPath = entry.slice(entry.indexOf('\t') + 1)
    addFoldersOf(entryPath, folders)
    if (!entry.startsWith(GITLINK_MODE, MARK_LENGTH)) return
    // A submodule whose name is not UTF-8 would read as missing, its folder as empty.
    if (entryPath.includes(UNREADABLE_NAME)) unreadable.push(entryPath)
    submodulePaths.push(entryPath)
  })
  const listed = await streamGit(folder, ['ls-files', '--stage', '-v', '-z'], (chunk) =>
    entries.push(chunk),
  )
  entries.end()
  if (listed.code !== 0) throw new Error(`Listing the submodules failed: ${listed.stderr.trim()}`)
  for (const name of unreadable) readableName(name, 'Submodule')
  return { submodulePaths, marked, trackedFolders: [...folders] }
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
  // One entry per ignored folder, not its files, read as it comes: ignored files beside tracked
  // ones (build output) are listed one by one, and only the folders are kept.
  const ignored: string[] = []
  const entries = nulSeparatedEntries((entry) => {
    if (entry.endsWith('/')) ignored.push(entry.slice(0, -1))
  })
  const listed = await streamGit(
    folder,
    ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory'],
    (chunk) => entries.push(chunk),
    { env: { GIT_CEILING_DIRECTORIES: platformPath().dirname(folder) } },
  )
  entries.end()
  if (listed.code !== 0) throw new Error(`Listing the ignored folders failed: ${listed.stderr}`)
  // Named after the listing ends: a throw while it streams would not reach the caller.
  for (const name of ignored) readableName(name, 'Ignored folder')
  const held = await Promise.all(
    ignored.map((name) =>
      withFileSystem((fs) =>
        fs.lstat(platformPath().join(folder, ...name.split('/'), '.git')),
      ).then(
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
  for (const name of trackedFolders) readableName(name, 'Tracked folder')
  const held = await mapWithConcurrency(trackedFolders, TRACKED_FOLDER_LOOKS, (name) =>
    withFileSystem((fs) => fs.lstat(platformPath().join(folder, ...name.split('/'), '.git'))).then(
      () => true,
      (error: unknown) => {
        if (isNotFound(error) || failureCode(error) === 'ENOTDIR') return false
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
 * The first other worktree of the same repository whose folder is inside `folder`, as Git lists
 * it, or null: such as a linked worktree made in an ignored `.worktrees/` folder, which holds no
 * `.git` of its own. Git deletes it, uncommitted edits and all, with `folder`. One that is not on
 * disk holds nothing.
 */
export async function nestedWorktree(folder: string) {
  const listed = await runGit(folder, ['worktree', 'list', '--porcelain', '-z'])
  if (listed.code !== 0) throw new Error(`Listing the worktrees failed: ${listed.stderr}`)
  const paths = listed.stdout
    .split('\0')
    .flatMap((line) => (line.startsWith('worktree ') ? [line.slice('worktree '.length)] : []))
  if (paths.length === 0) return null
  const top = await realPathOf(folder)
  const inside = await Promise.all(
    paths.map(async (listedPath) => {
      const real = await realPathOf(listedPath).catch(() => null)
      const relative = real === null ? '' : platformPath().relative(top, real)
      return (
        relative !== '' &&
        relative.split(platformPath().sep)[0] !== '..' &&
        !platformPath().isAbsolute(relative)
      )
    }),
  )
  return paths.find((_path, index) => inside[index]) ?? null
}

/**
 * Why a repository in a folder of a worktree's own checkout keeps it, or null: a worktree of the
 * same repository inside it (`nestedWorktree`), a `.git` in a folder its index tracks files in,
 * or in an ignored folder. Git deletes them with a worktree that has no submodule, and lists none
 * in `git status`; removal keeps the worktree for them whether it has submodules or not (QA round
 * 22 of #610, D22-2, and review round 9's F4), stricter than Git by design.
 */
async function folderRepository(folder: string, trackedFolders: readonly string[]) {
  const nested = await nestedWorktree(folder)
  if (nested !== null) {
    return worktreeFailure(
      'dirty-worktree',
      `Worktree ${nested} is inside this one. Remove it first, or force-remove to discard it.`,
    )
  }
  const tracked = await trackedRepository(folder, trackedFolders)
  if (tracked !== null) return trackedRepositoryRefusal(tracked)
  const ignored = await ignoredRepository(folder)
  return ignored === null ? null : ignoredRepositoryRefusal(ignored)
}

/** Why a worktree without submodules whose folders could not be looked in is kept. */
export const UNREADABLE_FOLDERS =
  'Its folders could not be checked for Git repositories of their own, so removing it could lose their work.'

/** `folderRepository`, or the refusal named `unreadable` when the folders could not be read. */
export function folderRepositoryRefusal(
  folder: string,
  trackedFolders: readonly string[],
  unreadable: string,
) {
  return folderRepository(folder, trackedFolders).catch(() =>
    worktreeFailure('dirty-worktree', unreadable),
  )
}

/**
 * Whether a submodule's folder with no checkout Git can read holds anything. Git makes it empty
 * for a submodule that is not checked out; a file put there, or a repository Git cannot open, is
 * listed by nothing, and Git deletes it with the worktree. A folder that is not there holds
 * nothing, and neither does a file an operating system leaves in it (`isOsLitter`); one that
 * cannot be read, or a file in its place, is taken to hold something.
 */
export async function folderHoldsSomething(folder: string) {
  try {
    const entries = await withFileSystem((fs) => fs.readDirectoryEntries(folder))
    return entries.some((entry) => !isOsLitter(entry))
  } catch (error) {
    return !isNotFound(error)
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
      withFileSystem((fs) => fs.lstat(platformPath().join(gitDir, entry))).then(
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
  const name = platformPathFor('posix').normalize(submodule.path)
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
  return ownRepositoryRefusal(name, submodule.folder, submodule.checkout.gitDir)
}
