import { access, mkdir, readdir } from 'node:fs/promises'
import path from 'node:path'
import {
  GIT_LOCAL_MUTATION_CHILD_LIMIT_MS,
  gitMutationChildBound,
  runBoundedGitMutation,
} from '../../services/git/git-mutation-bounds'
import { applyTreeDelta } from './workspace-handoff-git'
import {
  type CarryProgress,
  carryGit,
  moveCheckout,
  STOPPED,
  type SubmoduleCarry,
  submoduleMatchesSeed,
} from './workspace-handoff-submodule-carry'
import { applyWorktreeDelta } from './workspace-handoff-worktree-delta'

const BRANCH_PREFIX = 'refs/heads/'

function exists(target: string) {
  return access(target).then(
    () => true,
    () => false,
  )
}

/**
 * Creates the submodule's repository under the target's `modules` and connects its folder to it.
 * `--template=` leaves the new repository without a hook, and nothing here runs `git submodule`,
 * so no command from `.gitmodules` or from `submodule.<name>.update` runs either. Its `origin` is
 * the URL the source's has; the commits come from the source's repository on disk.
 */
async function createSubmoduleRepository(progress: CarryProgress) {
  const { carry } = progress
  const inUse = (await readdir(carry.folder).catch(() => [])).length > 0
  if (inUse || (await exists(carry.moduleDir))) {
    throw new Error(
      `Submodule ${carry.entry.path} cannot be checked out in the target Workspace: its folder or its repository there is already in use.`,
    )
  }
  await mkdir(path.dirname(carry.moduleDir), { recursive: true })
  await mkdir(carry.folder, { recursive: true })
  // From here the folder's content and the repository are this apply's, and its undo removes them.
  progress.created = true
  await carryGit(
    carry,
    ['init', '--quiet', '--template=', `--separate-git-dir=${carry.moduleDir}`],
    'Creating the repository of',
  )
  const worktree = path.relative(carry.moduleDir, carry.folder)
  await carryGit(carry, ['config', 'core.worktree', worktree], 'Configuring')
  if (carry.entry.originUrl === null) return
  // "--" keeps a URL that starts with a dash from being read as an option.
  await carryGit(carry, ['config', '--', 'remote.origin.url', carry.entry.originUrl], 'Configuring')
  await carryGit(
    carry,
    ['config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*'],
    'Configuring',
  )
}

/**
 * Fetches the submodule's snapshot, and with it every commit under it, from the source's
 * repository on disk. This is the one command that may read a repository from a folder; a new
 * repository also takes what the source knows of `origin`, so its status reads the same.
 */
async function fetchSeed(carry: SubmoduleCarry) {
  const { entry } = carry
  const originRefs = carry.target === null ? ['+refs/remotes/origin/*:refs/remotes/origin/*'] : []
  await carryGit(
    carry,
    [
      ...['-c', 'protocol.file.allow=always', '-c', 'gc.auto=0', 'fetch', '--quiet', '--no-tags'],
      ...['--no-recurse-submodules', '--no-write-fetch-head', entry.gitDir, entry.seed.ref],
      ...originRefs,
    ],
    'Fetching the snapshot of',
  )
  // A ref that was released and made again would bring another snapshot under the same name.
  await carryGit(
    carry,
    ['cat-file', '-e', `${entry.seed.commit}^{commit}`],
    'Reading the snapshot of',
  )
}

/**
 * Puts the checkout at the handoff's commit with `read-tree`, which runs no `post-checkout` hook.
 * A new checkout is on the branch the source's was on; one the target already had is detached,
 * so its own branches stay where they are.
 */
async function checkOutHead(progress: CarryProgress) {
  const { carry } = progress
  const { entry, target } = carry
  if (target === null) {
    await carryGit(
      carry,
      ['read-tree', '-m', '-u', '--no-recurse-submodules', entry.head],
      'Checking out',
    )
    if (entry.headRef?.startsWith(BRANCH_PREFIX)) {
      await carryGit(carry, ['update-ref', entry.headRef, entry.head], 'Checking out')
      await carryGit(carry, ['symbolic-ref', 'HEAD', entry.headRef], 'Checking out')
      return
    }
    await carryGit(carry, ['update-ref', '--no-deref', 'HEAD', entry.head], 'Checking out')
    return
  }
  if (target.head === null || target.head === entry.head) return
  await moveCheckout(carry, { from: target.head, to: entry.head }, 'Checking out')
  progress.moved = true
  await carryGit(
    carry,
    ['update-ref', '--no-deref', 'HEAD', entry.head, target.head],
    'Checking out',
  )
}

/** Carries one submodule: its repository, its commit, then its own index and files. */
async function carrySubmodule(progress: CarryProgress) {
  const { carry } = progress
  const { entry, folder } = carry
  if (carry.target === null) await createSubmoduleRepository(progress)
  await fetchSeed(carry)
  await checkOutHead(progress)
  const patch = { projectPath: folder, workingPath: folder, from: entry.head }
  await applyTreeDelta({
    ...patch,
    to: `${entry.seed.commit}^`,
    cached: true,
    operation: `submodule ${entry.path} handoff index patch`,
  })
  progress.index = true
  await applyWorktreeDelta({
    ...patch,
    to: entry.seed.commit,
    bytesOf: entry.seed.commit,
    operation: `submodule ${entry.path} handoff worktree patch`,
  })
  progress.worktree = true
  if (!(await submoduleMatchesSeed(folder, entry))) {
    throw new Error(`Submodule ${entry.path} did not match its handoff snapshot after apply.`)
  }
}

async function carryEach(carries: readonly SubmoduleCarry[], started: CarryProgress[]) {
  for (const carry of carries) {
    const progress: CarryProgress = {
      carry,
      created: false,
      moved: false,
      index: false,
      worktree: false,
    }
    started.push(progress)
    await carrySubmodule(progress)
  }
}

/**
 * Carries each submodule in turn. `started` gets every carry that was begun, the failed one too,
 * so the caller can take them back.
 *
 * Every Git child of a carry is stopped at the limit of a local Git mutation, the patches and the
 * comparisons too: a filter that waits while `git apply` writes a file (an LFS download) ends as
 * a refusal. A caller that already runs under a mutation's limit keeps its own.
 */
export async function carrySubmodules(
  carries: readonly SubmoduleCarry[],
  started: CarryProgress[],
) {
  if (carries.length === 0) return
  if (gitMutationChildBound(undefined) !== undefined) {
    await carryEach(carries, started)
    return
  }
  const { value: failure, stopped } = await runBoundedGitMutation(
    GIT_LOCAL_MUTATION_CHILD_LIMIT_MS,
    () =>
      carryEach(carries, started).then(
        () => null,
        (error: unknown) => (error instanceof Error ? error : new Error(String(error))),
      ),
  )
  if (failure === null) return
  if (stopped === null) throw failure
  throw new Error(`${failure.message}\n${STOPPED}`, { cause: failure })
}
