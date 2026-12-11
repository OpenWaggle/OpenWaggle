import { access, readdir } from 'node:fs/promises'
import { editedFlaggedFiles } from './workspace-handoff-flagged-files'
import { readIndexFlags } from './workspace-handoff-index-flags'
import { readSnapshotCheckout } from './workspace-handoff-manifest'
import type { SubmoduleCarry } from './workspace-handoff-submodule-carry'
import {
  type SubmoduleRefusalReason,
  WorkspaceHandoffSubmoduleRefusal,
  type WorkspaceRole,
} from './workspace-handoff-submodule-refusal'
import {
  checkoutRoot,
  indexedSubmodulePaths,
  inspectSubmoduleCheckout,
  submoduleFolder,
  submoduleGit,
  type SubmoduleLinks,
  submoduleLinks,
  submoduleMoved,
} from './workspace-handoff-submodule-state'

/** A Workspace a capture reads, by its part in the handoff and its folder. */
export interface CapturedWorkspace {
  readonly role: WorkspaceRole
  readonly folder: string
}

function exists(target: string) {
  return access(target).then(
    () => true,
    () => false,
  )
}

function linkedPaths(links: SubmoduleLinks) {
  return [...new Set([...links.head.keys(), ...links.index.keys(), ...links.worktree.keys()])]
}

/**
 * Refuses a submodule whose own submodules moved or have edits: its snapshot would name commits
 * and miss files that the one level a handoff carries does not bring.
 */
export async function refuseNestedChanges(input: {
  readonly folder: string
  readonly submodulePath: string
  /** The Workspace being captured: the handoff's source, or its target before the apply. */
  readonly workspace: CapturedWorkspace
  readonly trees: { readonly head: string; readonly index: string; readonly worktree: string }
}) {
  const links = await submoduleLinks(input.folder, input.trees)
  const changed = await Promise.all(
    linkedPaths(links).map(async (nested) => {
      if (submoduleMoved(links, nested)) return nested
      const checkout = await inspectSubmoduleCheckout(submoduleFolder(input.folder, nested))
      return checkout?.dirty ? nested : null
    }),
  )
  const nested = changed.find((name) => name !== null)
  if (nested === undefined) return
  throw new WorkspaceHandoffSubmoduleRefusal('nested-submodule-changed', input.submodulePath, {
    [input.workspace.role]: input.workspace.folder,
    nested: { in: input.workspace.role, path: `${input.submodulePath}/${nested}` },
  })
}

/**
 * The first submodule under the checkout in `folder`, at any depth, that is checked out and has
 * a file with an edit Git is told not to look at, with that file; null when there is none.
 */
async function hiddenEditBelow(
  folder: string,
  within: string,
): Promise<{ readonly path: string; readonly file: string } | null> {
  const found = await Promise.all(
    (await indexedSubmodulePaths(folder)).map(async (name) => {
      const nested = submoduleFolder(folder, name)
      const head = await submoduleGit(nested, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])
      if (head.code !== 0) return null
      const flags = await readIndexFlags(nested)
      // Its index is at its HEAD wherever `git status` reads it clean, and a file that shows in
      // `git status` is refused as a change of the nested submodule already.
      const [edited] = await editedFlaggedFiles({
        workingPath: nested,
        tree: head.stdout.trim(),
        flags,
      })
      const nestedPath = `${within}/${name}`
      return edited ? { path: nestedPath, file: edited.path } : hiddenEditBelow(nested, nestedPath)
    }),
  )
  return found.find((nested) => nested !== null) ?? null
}

/**
 * Refuses a submodule that has, in a submodule of its own at any depth, an edit Git is told not
 * to look at. `git status` reads such a submodule clean, so nothing else would carry the edit or
 * say that it stays behind.
 */
export async function refuseNestedHiddenEdits(input: {
  readonly folder: string
  readonly submodulePath: string
  readonly workspace: CapturedWorkspace
}) {
  const nested = await hiddenEditBelow(input.folder, input.submodulePath)
  if (nested === null) return
  throw new WorkspaceHandoffSubmoduleRefusal('nested-submodule-hidden-edit', input.submodulePath, {
    [input.workspace.role]: input.workspace.folder,
    nested: { in: input.workspace.role, ...nested },
  })
}

/** Whether the source's repository still holds the snapshot the handoff recorded for a carry. */
async function sourceSnapshotKept(carry: SubmoduleCarry) {
  const { gitDir, seed } = carry.entry
  if (!(await exists(gitDir))) return false
  const kept = await submoduleGit(gitDir, ['rev-parse', '--verify', '--quiet', seed.ref])
  return kept.code === 0 && kept.stdout.trim() === seed.commit
}

/** Why one carry cannot go into the target as it is now, or null. */
async function carryRefusal(carry: SubmoduleCarry, headLink: string | undefined) {
  if (!(await sourceSnapshotKept(carry))) return 'source-snapshot-gone'
  const { target } = carry
  if (target !== null) {
    if (target.head === null || target.head !== headLink) return 'target-at-another-commit'
    return target.dirty ? 'target-has-edits' : null
  }
  if ((await readdir(carry.folder).catch(() => [])).length > 0) return 'target-folder-in-use'
  return (await exists(carry.moduleDir)) ? 'target-repository-without-checkout' : null
}

/**
 * Why a submodule the handoff does not carry cannot stay or change in the target, or null.
 *
 * One that moved is not carried because the source has no checkout of it, so only its commit in
 * the project changes: that is exact for a target with no checkout either, and wrong for one that
 * has its files. One that did not move is left alone, and a target that has it checked out must
 * have it as its HEAD names it, or the target would not read as the source does afterwards.
 */
async function uncarriedRefusal(root: string, links: SubmoduleLinks, submodulePath: string) {
  const checkout = await inspectSubmoduleCheckout(submoduleFolder(root, submodulePath))
  if (checkout === null) return null
  if (submoduleMoved(links, submodulePath)) {
    const removed = !links.index.has(submodulePath) || !links.worktree.has(submodulePath)
    return removed ? 'removed-in-source' : 'moved-without-checkout'
  }
  if (checkout.head !== links.head.get(submodulePath)) return 'target-at-another-commit'
  return checkout.dirty ? 'target-has-edits' : null
}

/**
 * Refuses, before the apply writes anything, every submodule the handoff cannot put into this
 * target safely, by name.
 */
export async function assertSubmodulesFitTarget(input: {
  readonly projectPath: string
  readonly workingPath: string
  readonly snapshotRef: string
  /** The trees of the target's HEAD and of the snapshot's index and files. */
  readonly trees: { readonly head: string; readonly index: string; readonly worktree: string }
  readonly carries: readonly SubmoduleCarry[]
}) {
  const links = await submoduleLinks(input.projectPath, input.trees)
  const carried = new Set(input.carries.map((carry) => carry.entry.path))
  const others = linkedPaths(links).filter((submodulePath) => !carried.has(submodulePath))
  const root = others.length === 0 ? '' : await checkoutRoot(input.workingPath)
  const refusals: (readonly [string, SubmoduleRefusalReason | null])[] = await Promise.all([
    ...input.carries.map(
      async (carry) =>
        [carry.entry.path, await carryRefusal(carry, links.head.get(carry.entry.path))] as const,
    ),
    ...others.map(
      async (submodulePath) =>
        [submodulePath, await uncarriedRefusal(root, links, submodulePath)] as const,
    ),
  ])
  const [submodulePath, reason] = refusals
    .toSorted(([left], [right]) => left.localeCompare(right))
    .find(([, why]) => why !== null) ?? [null, null]
  if (submodulePath === null || reason === null) return
  throw new WorkspaceHandoffSubmoduleRefusal(reason, submodulePath, {
    source: await readSnapshotCheckout(input.projectPath, input.snapshotRef),
    target: input.workingPath,
  })
}
