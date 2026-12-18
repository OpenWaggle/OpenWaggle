import { platformPath } from '../../platform/platform-services'
import { realPathOf } from './platform-files'
import { runGit, type RunGitOptions } from './run-git'
import { missingFilterPrograms, missingFilterSentence } from './workspace-handoff-required-filters'
import { nulSeparatedEntries, streamGit } from './stream-git'
import { isOsLitter } from './os-litter'
import { readableName } from './unreadable-name'
import { isNotFound, withFileSystem } from '../../platform/platform-file-errors'

/** The mode of a tree entry that names a submodule's commit. */
const GITLINK_ENTRY_PREFIX = '160000 commit '
/** The mode of an index entry that names a submodule's commit. */
const GITLINK_MODE = '160000 '
const MODULES_FOLDER = 'modules'

/**
 * Runs Git in a submodule's folder and nowhere else. Git looks for a repository in the folders
 * above the one it runs in, so in a submodule folder that is not checked out it would act on the
 * project around it: the ceiling stops it there, and the command fails instead.
 */
export function submoduleGit(folder: string, args: string[], options: RunGitOptions = {}) {
  return runGit(folder, args, {
    ...options,
    env: { ...options.env, GIT_CEILING_DIRECTORIES: platformPath().dirname(folder) },
  })
}

/** The top folder of the checkout `workingPath` is in, which a tree's paths start from. */
export async function checkoutRoot(workingPath: string) {
  const result = await runGit(workingPath, ['rev-parse', '--show-toplevel'])
  if (result.code !== 0) {
    throw new Error(`Finding the top of the Workspace failed: ${result.stderr.trim()}`)
  }
  return realPathOf(result.stdout.trim())
}

/** A checkout's own Git directory: a linked worktree's is under the repository's `worktrees`. */
export async function checkoutGitDir(workingPath: string) {
  const result = await runGit(workingPath, ['rev-parse', '--absolute-git-dir'])
  if (result.code !== 0) {
    throw new Error(`Finding the Workspace's Git directory failed: ${result.stderr.trim()}`)
  }
  return realPathOf(result.stdout.trim())
}

/**
 * The folder of the submodule a tree names at `submodulePath`, under the checkout's top folder.
 * A tree comes from a commit, so its paths are not trusted to stay inside the checkout.
 */
export function submoduleFolder(root: string, submodulePath: string) {
  const segments = submodulePath.split('/')
  const unsafe = segments.some((segment) => segment === '' || segment === '.' || segment === '..')
  if (unsafe || platformPath().isAbsolute(submodulePath) || segments.includes('.git')) {
    throw new Error(`Submodule path "${submodulePath}" does not stay inside the Workspace.`)
  }
  return platformPath().join(root, ...segments)
}

/**
 * The submodule paths in a checkout's index. An index that cannot be read lists none, or throws
 * when the caller `required` it.
 */
export async function indexedSubmodulePaths(
  workingPath: string,
  options: { readonly required?: boolean } = {},
) {
  const paths: string[] = []
  const entries = nulSeparatedEntries((entry) => {
    if (entry.startsWith(GITLINK_MODE)) paths.push(entry.slice(entry.indexOf('\t') + 1))
  })
  const listed = await streamGit(workingPath, ['ls-files', '--stage', '-z'], (chunk) =>
    entries.push(chunk),
  )
  entries.end()
  if (listed.code === 0) return paths
  if (options.required) throw new Error(`Listing the submodules failed: ${listed.stderr.trim()}`)
  return []
}

/** The commit each submodule path of `tree` names. */
export async function gitlinksOf(projectPath: string, tree: string) {
  const links = new Map<string, string>()
  const entries = nulSeparatedEntries((entry) => {
    if (!entry.startsWith(GITLINK_ENTRY_PREFIX)) return
    const tab = entry.indexOf('\t')
    links.set(entry.slice(tab + 1), entry.slice(GITLINK_ENTRY_PREFIX.length, tab))
  })
  const listed = await streamGit(projectPath, ['ls-tree', '-r', '-z', tree], (chunk) =>
    entries.push(chunk),
  )
  entries.end()
  if (listed.code !== 0) {
    throw new Error(`Listing the submodules of a snapshot failed: ${listed.stderr.trim()}`)
  }
  return links
}

/** The commit each submodule path has in a checkout's HEAD, its index and its files. */
export interface SubmoduleLinks {
  readonly head: ReadonlyMap<string, string>
  readonly index: ReadonlyMap<string, string>
  readonly worktree: ReadonlyMap<string, string>
}

/** The submodule commits of a snapshot's three trees; equal trees are listed once. */
export async function submoduleLinks(
  projectPath: string,
  trees: { readonly head: string; readonly index: string; readonly worktree: string },
) {
  const listed = new Map<string, Promise<Map<string, string>>>()
  const linksOf = (tree: string) => {
    const known = listed.get(tree) ?? gitlinksOf(projectPath, tree)
    listed.set(tree, known)
    return known
  }
  const [head, index, worktree] = await Promise.all([
    linksOf(trees.head),
    linksOf(trees.index),
    linksOf(trees.worktree),
  ])
  return { head, index, worktree } satisfies SubmoduleLinks
}

/** Whether a submodule's commit differs between HEAD, the index and the files. */
export function submoduleMoved(links: SubmoduleLinks, submodulePath: string) {
  const inIndex = links.index.get(submodulePath)
  return links.head.get(submodulePath) !== inIndex || inIndex !== links.worktree.get(submodulePath)
}

/** A submodule that is checked out: its repository, where its HEAD is, and whether it has edits. */
export interface SubmoduleCheckout {
  /** The submodule's own Git directory. */
  readonly gitDir: string
  /** The commit its HEAD is at, or null before its first commit. */
  readonly head: string | null
  /** The branch its HEAD is on (`refs/heads/main`), or null when detached. */
  readonly headRef: string | null
  /** Modified, staged or untracked files, or a submodule of its own that has them or moved. */
  readonly dirty: boolean
}

/**
 * The checkout in a submodule's folder, or null when the folder holds none. `named` is how a
 * refusal names the submodule: "submodule lib of the target Workspace (the worktree of branch ow/work)".
 */
export async function inspectSubmoduleCheckout(folder: string, named?: string) {
  const located = await submoduleGit(folder, ['rev-parse', '--absolute-git-dir']).catch(() => null)
  if (located?.code !== 0) return null
  const [head, headRef, status] = await Promise.all([
    submoduleGit(folder, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']),
    submoduleGit(folder, ['symbolic-ref', '--quiet', 'HEAD']),
    submoduleGit(folder, [
      'status',
      '--porcelain',
      '--untracked-files=normal',
      '--ignore-submodules=none',
    ]),
  ])
  if (status.code !== 0) {
    // Git reads a file it cannot tell from the index through its filter, to compare the two.
    const [missing] = await missingFilterPrograms(folder, 'clean', submoduleGit)
    if (missing) {
      throw new Error(missingFilterSentence(missing, named ?? `the submodule in ${folder}`))
    }
    throw new Error(
      `Reading the state of the submodule in ${folder} failed: ${status.stderr.trim()}`,
    )
  }
  const checkout: SubmoduleCheckout = {
    gitDir: await realPathOf(located.stdout.trim()),
    head: head.code === 0 ? head.stdout.trim() : null,
    headRef: headRef.code === 0 ? headRef.stdout.trim() : null,
    dirty: status.stdout.trim() !== '',
  }
  return checkout
}

/**
 * Where a submodule keeps its repository, relative to the checkout around it: under that
 * checkout's `modules` (its name there), inside its own folder, or somewhere else.
 */
export type SubmoduleLayout =
  | { readonly kind: 'module'; readonly name: string }
  | { readonly kind: 'embedded' }
  | { readonly kind: 'elsewhere' }

export function submoduleLayout(input: {
  readonly parentGitDir: string
  readonly folder: string
  readonly gitDir: string
}) {
  if (input.gitDir === platformPath().join(input.folder, '.git')) {
    return { kind: 'embedded' } satisfies SubmoduleLayout
  }
  const path = platformPath()
  const name = path.relative(path.join(input.parentGitDir, MODULES_FOLDER), input.gitDir)
  const segments = name.split(path.sep)
  const outside = name === '' || path.isAbsolute(name) || segments.includes('..')
  if (outside) return { kind: 'elsewhere' } satisfies SubmoduleLayout
  return { kind: 'module', name: segments.join('/') } satisfies SubmoduleLayout
}
/** The Git directory a submodule named `name` has in the checkout whose Git directory is given. */
export function moduleGitDir(parentGitDir: string, name: string) {
  const segments = name.split('/')
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    throw new Error(`Submodule name "${name}" does not stay inside the Git directory.`)
  }
  return platformPath().join(parentGitDir, MODULES_FOLDER, ...segments)
}

/** Folders deeper than this under a Git directory's `modules` are not read: the worktree is kept. */
const MAX_MODULES_FOLDER_DEPTH = 64

/** A submodule repository in a `modules` folder that goes with a worktree. */
interface ModuleRepository {
  /** Its Git directory. */
  readonly gitDir: string
  /** Its name, through the submodules it is in: `A/N` for `modules/A/modules/N`. */
  readonly name: string
}

/**
 * Whether `folder` is a repository: a `HEAD` and an `objects` folder. `HEAD` may be a symbolic
 * link, as `core.preferSymlinkRefs` writes it, and one whose branch is only in `packed-refs` leads
 * nowhere, so the link itself is read.
 */
async function isRepository(folder: string) {
  const path = platformPath()
  const [head, objects] = await Promise.all([
    withFileSystem((fs) => fs.lstat(path.join(folder, 'HEAD'))).catch(() => null),
    withFileSystem((fs) => fs.stat(path.join(folder, 'objects'))).catch(() => null),
  ])
  const headIsThere = head?.type === 'File' || head?.type === 'SymbolicLink'
  return headIsThere && objects?.type === 'Directory'
}

/** No entries for a folder that is not there; any other failure stands. */
function noEntries(error: unknown) {
  if (isNotFound(error)) return []
  throw error
}

/**
 * Every repository under `folder`, at every depth. A submodule's name may hold slashes
 * (`modules/libs/a`), and a nested submodule's repository is under the `modules` folder of the one
 * it is in (`modules/A/modules/N`). Outside the repositories it holds only folders, as Git makes
 * it: anything else, such as a file, a link or a folder with a `HEAD` and no `objects`, is not
 * known to be safe to delete, and throws, as a folder that cannot be listed does. Empty folders
 * hold nothing, and neither does a file an operating system leaves there (`isOsLitter`).
 */
async function repositoriesIn(
  folder: string,
  prefix: string,
  depth: number,
): Promise<ModuleRepository[]> {
  if (depth > MAX_MODULES_FOLDER_DEPTH) {
    throw new Error(`Submodule repositories are nested deeper than can be checked in ${folder}.`)
  }
  const path = platformPath()
  const entries = await withFileSystem((fs) => fs.readDirectoryEntries(folder)).catch(noEntries)
  const found = await Promise.all(
    entries.map(async (entry) => {
      if (isOsLitter(entry)) return []
      const child = path.join(folder, entry.name)
      const name = `${prefix}${readableName(entry.name, 'Modules entry')}`
      if (entry.type !== 'Directory') {
        throw new Error(`${child} is in a modules folder and is no submodule repository.`)
      }
      if (!(await isRepository(child))) return repositoriesIn(child, `${name}/`, depth + 1)
      const below = await repositoriesIn(path.join(child, MODULES_FOLDER), `${name}/`, depth + 1)
      // The outer one first: checking it out brings back those inside it.
      return [{ gitDir: child, name }, ...below]
    }),
  )
  return found.flat()
}

/**
 * Orders submodule names as a tree, by their parts and each part by its code units: `A`, then
 * `A/N` inside it, then `A-b` and `B`. Each one comes right before those inside it, and the order
 * is the same wherever it runs, as no folder listing nor locale is.
 */
function byNameOutermostFirst(left: ModuleRepository, right: ModuleRepository) {
  const leftParts = left.name.split('/')
  const rightParts = right.name.split('/')
  for (let index = 0; index < Math.min(leftParts.length, rightParts.length); index += 1) {
    const [a = '', b = ''] = [leftParts[index], rightParts[index]]
    if (a !== b) return a < b ? -1 : 1
  }
  return leftParts.length - rightParts.length
}

/** A Git directory whose `modules` folder goes with a worktree, and how its submodules are named. */
export interface ModulesRoot {
  readonly gitDir: string
  /** The path of the submodule it belongs to, ending in `/`, or empty for the worktree. */
  readonly prefix: string
}

/**
 * The submodule repositories in the `modules` folders of `roots` that no checked-out submodule
 * uses (`used` holds their Git directories). Git keeps one there after `git submodule deinit`,
 * after `git rm`, and after a checkout of a commit without it, which may leave its folder and its
 * edits behind, and deletes it with the worktree, with its stash, branches and reflog. By name,
 * each one before those inside it (`byNameOutermostFirst`).
 */
export async function repositoriesNotCheckedOut(
  roots: readonly ModulesRoot[],
  used: ReadonlySet<string>,
) {
  const path = platformPath()
  const found = await Promise.all(
    roots.map((root) => repositoriesIn(path.join(root.gitDir, MODULES_FOLDER), root.prefix, 0)),
  )
  const byGitDir = new Map(found.flat().map((repository) => [repository.gitDir, repository]))
  // A folder lists its entries in another order on each platform (A first on macOS, B on Linux):
  // sorted, removal names the same one everywhere.
  return [...byGitDir.values()]
    .filter((repository) => !used.has(repository.gitDir))
    .toSorted(byNameOutermostFirst)
}
