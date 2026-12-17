import { platformPath } from '../../platform/platform-services'
import { pathExists } from './platform-files'
import { withoutPersonHooks } from './git-child-hooks'
import { applyTreeDelta } from './workspace-handoff-git'
import { writeLfsFilesOf } from './workspace-handoff-lfs'
import { WITHOUT_LFS_DOWNLOADS } from './workspace-handoff-lfs-downloads'
import {
  type CarryProgress,
  carryGit,
  moveCheckout,
  type SubmoduleCarry,
  submoduleMatchesSeed,
} from './workspace-handoff-submodule-carry'
import { carryHidden } from './workspace-handoff-submodule-hidden'
import { bringLfsObjectsOf } from './workspace-handoff-submodule-lfs-objects'
import { lfsSettingArguments, ownLfsSettings } from './workspace-handoff-submodule-lfs-settings'
import { namedWorkspace } from './workspace-handoff-submodule-refusal'
import { applyWorktreeDelta } from './workspace-handoff-worktree-delta'
import { withFileSystem } from '../../platform/platform-file-errors'

const BRANCH_PREFIX = 'refs/heads/'

/**
 * Creates the submodule's repository under the target's `modules` and connects its folder to it.
 * `--template=` leaves the new repository without a hook, and nothing here runs `git submodule`,
 * so no command from `.gitmodules` or from `submodule.<name>.update` runs either. Its `origin` is
 * the URL the source's has; the commits come from the source's repository on disk. Of the
 * settings the source's repository keeps for itself, it gets the ones of Git LFS and no other.
 */
async function createSubmoduleRepository(progress: CarryProgress) {
  const { carry } = progress
  const inUse =
    (await withFileSystem((fs) => fs.readDirectory(carry.folder)).catch(() => [])).length > 0
  if (inUse || (await pathExists(carry.moduleDir))) {
    const target = await namedWorkspace('target', carry.workspace)
    throw new Error(
      `Submodule ${carry.entry.path} cannot be checked out in ${target}: its folder or its repository there is already in use.`,
    )
  }
  await withFileSystem((fs) =>
    fs.makeDirectory(platformPath().dirname(carry.moduleDir), { recursive: true }),
  )
  await withFileSystem((fs) => fs.makeDirectory(carry.folder, { recursive: true }))
  // From here the folder's content and the repository are this apply's, and its undo removes them.
  progress.created = true
  await carryGit(
    carry,
    ['init', '--quiet', '--template=', `--separate-git-dir=${carry.moduleDir}`],
    'Creating the repository of',
  )
  const worktree = platformPath().relative(carry.moduleDir, carry.folder)
  await carryGit(carry, ['config', 'core.worktree', worktree], 'Configuring')
  // Git LFS as the source's repository of the submodule has it set up for itself alone. One
  // setting at a time: each write locks the config file.
  const settings = await ownLfsSettings(carry.entry.gitDir)
  await settings.reduce(
    (written, setting) =>
      written.then(() => carryGit(carry, lfsSettingArguments(setting), 'Configuring')),
    Promise.resolve(''),
  )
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
      [...WITHOUT_LFS_DOWNLOADS, 'read-tree', '-m', '-u', '--no-recurse-submodules', entry.head],
      'Checking out',
    )
    // Git wrote the files kept with LFS as their pointers, so that nothing was downloaded.
    await writeLfsFilesOf(carry.folder, entry.head)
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
  // The bytes of the submodule's LFS files, which only the source's repository may have.
  await bringLfsObjectsOf(carry)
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
  await carryHidden(progress)
  if (!(await submoduleMatchesSeed(folder, entry))) {
    throw new Error(`Submodule ${entry.path} did not match its handoff snapshot after apply.`)
  }
}

/**
 * Carries each submodule in turn. `started` gets every carry that was begun, the failed one too,
 * so the caller can take them back.
 *
 * The apply this is part of runs as a Git mutation (`asGitMutation`), so every Git child
 * of a carry is stopped at a local mutation's limit, the patches and the comparisons too: a
 * filter that waits while `git apply` writes a file (an LFS download) ends as a refusal. None of
 * them runs a hook (`withoutPersonHooks`).
 */
export async function carrySubmodules(
  carries: readonly SubmoduleCarry[],
  started: CarryProgress[],
) {
  const [first] = carries
  if (first === undefined) return
  // The person's hooks are for the person's changes, not for what a carry writes in a submodule.
  await withoutPersonHooks(first.parentGitDir, async () => {
    for (const carry of carries) {
      const progress: CarryProgress = {
        carry,
        created: false,
        moved: false,
        index: false,
        worktree: false,
        hidden: false,
      }
      started.push(progress)
      await carrySubmodule(progress)
    }
  })
}
