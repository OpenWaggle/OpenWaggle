import { randomUUID } from 'node:crypto'
import { access } from 'node:fs/promises'
import { createLogger } from '../../logger'
import {
  SNAPSHOT_INDEX_SUBJECT,
  SNAPSHOT_WORKTREE_SUBJECT,
  snapshotCommit,
  workspaceTrees,
  ZERO_OBJECT_ID,
} from './workspace-handoff-git'
import { isCarried, type SubmoduleEntry } from './workspace-handoff-manifest'
import {
  checkoutGitDir,
  checkoutRoot,
  gitlinksOf,
  inspectSubmoduleCheckout,
  submoduleFolder,
  submoduleGit,
  submoduleLayout,
} from './workspace-handoff-submodule-state'

const logger = createLogger('workspace-handoff-submodules')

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

/**
 * A snapshot of a submodule's own index and files on its HEAD, kept alive by a ref in the
 * submodule's repository. It also keeps a commit of the submodule that no branch holds, so a
 * deferred apply can still fetch it.
 */
async function captureSubmoduleSeed(folder: string, head: string, workspaceId: string) {
  const trees = await workspaceTrees(folder)
  const staged = await snapshotCommit({
    workingPath: folder,
    tree: trees.indexTree,
    parent: head,
    message: SNAPSHOT_INDEX_SUBJECT,
    operation: 'Creating submodule index handoff snapshot',
  })
  const commit = await snapshotCommit({
    workingPath: folder,
    tree: trees.worktreeTree,
    parent: staged,
    message: SNAPSHOT_WORKTREE_SUBJECT,
    operation: 'Creating submodule handoff snapshot',
  })
  // Its own name per capture: two captures of one Workspace never share or replace a ref.
  const ref = `refs/openwaggle/workspace-handoffs/${workspaceId}-${randomUUID()}`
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
}) {
  const folder = submoduleFolder(input.root, input.submodulePath)
  const checkout = await inspectSubmoduleCheckout(folder)
  if (!checkout || checkout.head === null) return null
  if (checkout.head !== input.links.worktree.get(input.submodulePath)) {
    throw new Error(`Submodule ${input.submodulePath} changed while its Workspace was captured.`)
  }
  const layout = submoduleLayout({
    parentGitDir: input.parentGitDir,
    folder,
    gitDir: checkout.gitDir,
  })
  const carried = submoduleMoved(input.links, input.submodulePath) || checkout.dirty
  const entry: SubmoduleEntry = {
    path: input.submodulePath,
    gitDir: checkout.gitDir,
    moduleName: layout.kind === 'module' ? layout.name : null,
    embedded: layout.kind === 'embedded',
    head: checkout.head,
    headRef: checkout.headRef,
    originUrl: carried ? await originUrlOf(folder) : null,
    seed: carried ? await captureSubmoduleSeed(folder, checkout.head, input.workspaceId) : null,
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
  const captured = await Promise.allSettled(
    paths.map((submodulePath) =>
      captureSubmodule({
        root,
        parentGitDir,
        submodulePath,
        links: input.links,
        workspaceId: input.workspaceId,
      }),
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
      const present = await access(entry.gitDir).then(
        () => true,
        () => false,
      )
      if (!present) return
      const released = await submoduleGit(entry.gitDir, ['update-ref', '-d', entry.seed.ref])
      if (released.code === 0) return
      logger.warn('Could not release a submodule handoff snapshot', {
        submodule: entry.path,
        ref: entry.seed.ref,
        stderr: released.stderr.trim(),
      })
    }),
  )
}
