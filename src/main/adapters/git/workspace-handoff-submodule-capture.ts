import { snapshotCommits } from './workspace-handoff-file-bytes'
import { createLogger } from '../../logger'
import { withoutPersonHooks } from './git-child-hooks'
import { SNAPSHOT_WORKTREE_SUBJECT, workspaceTrees, ZERO_OBJECT_ID } from './workspace-handoff-git'
import { runGit } from './run-git'
import {
  isCarried,
  readSnapshotSubmodules,
  type SubmoduleEntry,
} from './workspace-handoff-manifest'
import {
  type CapturedWorkspace,
  refuseNestedChanges,
  refuseNestedHiddenEdits,
} from './workspace-handoff-submodule-guard'
import { hasFilesGitDoesNotLookAt } from './workspace-handoff-submodule-hidden'
import {
  namedSubmodule,
  namedWorkspace,
  type WorkspaceRole,
} from './workspace-handoff-submodule-refusal'
import {
  checkoutGitDir,
  checkoutRoot,
  inspectSubmoduleCheckout,
  submoduleFolder,
  submoduleGit,
  submoduleLayout,
  type SubmoduleLinks,
  submoduleMoved,
} from './workspace-handoff-submodule-state'
import { withFileSystem } from '../../platform/platform-file-errors'

const logger = createLogger('workspace-handoff-submodules')

/**
 * A snapshot of a submodule's own index and files on its HEAD, kept alive by a ref in the
 * submodule's repository. It also keeps a commit of the submodule that no branch holds, so a
 * deferred apply can still fetch it.
 */
async function captureSubmoduleSeed(input: {
  readonly folder: string
  readonly submodulePath: string
  readonly head: string
  readonly workspaceId: string
  readonly workspace: CapturedWorkspace
}) {
  const { folder, head, workspaceId } = input
  const trees = await workspaceTrees(folder, {
    checkout: await namedSubmodule(
      input.submodulePath,
      input.workspace.role,
      input.workspace.folder,
    ),
  })
  await refuseNestedChanges({
    folder,
    submodulePath: input.submodulePath,
    workspace: input.workspace,
    trees: { head, index: trees.indexTree, worktree: trees.worktreeTree },
  })
  const commit = await snapshotCommits({
    workingPath: folder,
    head,
    trees,
    message: SNAPSHOT_WORKTREE_SUBJECT,
    label: 'submodule',
    named: {
      workspace: await namedWorkspace(input.workspace.role, input.workspace.folder),
      within: `${input.submodulePath}/`,
    },
  })
  // Its own name per capture: two captures of one Workspace never share or replace a ref.
  const ref = `refs/openwaggle/workspace-handoffs/${workspaceId}-${globalThis.crypto.randomUUID()}`
  const anchored = await submoduleGit(folder, ['update-ref', ref, commit, ZERO_OBJECT_ID])
  if (anchored.code !== 0) {
    throw new Error(`Anchoring submodule handoff snapshot failed: ${anchored.stderr.trim()}`)
  }
  return { ref, commit }
}

async function originUrlOf(folder: string) {
  const url = await submoduleGit(folder, ['config', '--get', 'remote.origin.url'])
  return url.code === 0 && url.stdout.trim() !== '' ? url.stdout.trim() : null
}

/**
 * The entry of one submodule path, or null when no checkout is in its folder. A submodule that
 * moved, is new, or has edits inside gets a snapshot of its own.
 */
async function captureSubmodule(input: {
  readonly root: string
  readonly parentGitDir: string
  readonly submodulePath: string
  readonly links: SubmoduleLinks
  readonly workspaceId: string
  readonly workspace: CapturedWorkspace
}) {
  const folder = submoduleFolder(input.root, input.submodulePath)
  const { role, folder: workspaceFolder } = input.workspace
  const checkout = await inspectSubmoduleCheckout(
    folder,
    await namedSubmodule(input.submodulePath, role, workspaceFolder),
  )
  if (!checkout || checkout.head === null) return null
  if (checkout.head !== input.links.worktree.get(input.submodulePath)) {
    const workspace = await namedWorkspace(role, workspaceFolder)
    throw new Error(`Submodule ${input.submodulePath} changed while ${workspace} was captured.`)
  }
  // Whether or not the submodule itself changed: Git reads it clean with such an edit below it.
  await refuseNestedHiddenEdits({
    folder,
    submodulePath: input.submodulePath,
    workspace: input.workspace,
  })
  const layout = submoduleLayout({
    parentGitDir: input.parentGitDir,
    folder,
    gitDir: checkout.gitDir,
  })
  // A file Git is told not to look at can hold an edit that `git status` does not show.
  const carried =
    submoduleMoved(input.links, input.submodulePath) ||
    checkout.dirty ||
    (await hasFilesGitDoesNotLookAt(folder))
  const entry: SubmoduleEntry = {
    path: input.submodulePath,
    gitDir: checkout.gitDir,
    moduleName: layout.kind === 'module' ? layout.name : null,
    embedded: layout.kind === 'embedded',
    head: checkout.head,
    headRef: checkout.headRef,
    originUrl: carried ? await originUrlOf(folder) : null,
    seed: carried
      ? await captureSubmoduleSeed({
          folder,
          submodulePath: input.submodulePath,
          head: checkout.head,
          workspaceId: input.workspaceId,
          workspace: input.workspace,
        })
      : null,
  }
  return entry
}

/**
 * The submodules checked out in a captured checkout, each carried one with its own snapshot.
 * A failure releases the snapshots already taken.
 */
export async function captureSubmoduleSeeds(input: {
  readonly workingPath: string
  readonly workspaceId: string
  /** The part the captured Workspace has in the handoff, for a refusal's sentence. */
  readonly role: WorkspaceRole
  readonly links: SubmoduleLinks
}) {
  const paths = [
    ...new Set([
      ...input.links.head.keys(),
      ...input.links.index.keys(),
      ...input.links.worktree.keys(),
    ]),
  ].toSorted()
  if (paths.length === 0) return []
  const [root, parentGitDir] = await Promise.all([
    checkoutRoot(input.workingPath),
    checkoutGitDir(input.workingPath),
  ])
  // A submodule's snapshot and the ref that keeps it are the app's own, in the submodule's
  // repository: the person's hooks are for the person's changes, and none runs for these.
  const captured = await withoutPersonHooks(parentGitDir, () =>
    Promise.allSettled(
      paths.map((submodulePath) =>
        captureSubmodule({
          root,
          parentGitDir,
          submodulePath,
          links: input.links,
          workspaceId: input.workspaceId,
          workspace: { role: input.role, folder: input.workingPath },
        }),
      ),
    ),
  )
  const entries = captured.flatMap((result) =>
    result.status === 'fulfilled' && result.value ? [result.value] : [],
  )
  const failure = captured.find((result) => result.status === 'rejected')
  if (failure) {
    await releaseSubmoduleSeeds(entries)
    throw failure.reason instanceof Error ? failure.reason : new Error(String(failure.reason))
  }
  return entries
}

/** Deletes the refs that keep submodule snapshots alive; a repository that is gone has none. */
export async function releaseSubmoduleSeeds(entries: readonly SubmoduleEntry[]) {
  await Promise.all(
    entries.filter(isCarried).map(async (entry) => {
      const present = await withFileSystem((fs) => fs.access(entry.gitDir)).then(
        () => true,
        () => false,
      )
      if (!present) return
      const released = await withoutPersonHooks(entry.gitDir, () =>
        submoduleGit(entry.gitDir, ['update-ref', '-d', entry.seed.ref]),
      )
      if (released.code === 0) return
      logger.warn('Could not release a submodule handoff snapshot', {
        submodule: entry.path,
        ref: entry.seed.ref,
        stderr: released.stderr.trim(),
      })
    }),
  )
}

/**
 * Releases the submodule snapshots a handoff snapshot records. A snapshot whose record cannot be
 * read is released all the same: its ref must not stay because of it.
 */
export async function releaseRecordedSubmoduleSeeds(projectPath: string, snapshotRef: string) {
  const anchored = await runGit(projectPath, ['rev-parse', '--verify', '--quiet', snapshotRef])
  if (anchored.code !== 0) return
  try {
    await releaseSubmoduleSeeds(await readSnapshotSubmodules(projectPath, snapshotRef))
  } catch (error) {
    logger.warn('Could not read the submodules of a handoff snapshot to release them', {
      snapshotRef,
      error: String(error),
    })
  }
}
