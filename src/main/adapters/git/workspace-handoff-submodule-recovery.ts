import * as Effect from 'effect/Effect'
import { pathExists } from './platform-files'
import type { PlatformError } from 'effect/PlatformError'
import { platformPath } from '../../platform/platform-services'
import { withoutPersonHooks } from './git-child-hooks'
import type { ApplyMarker } from './workspace-handoff-apply-marker'
import { removeLeftoverByteFiles } from './workspace-handoff-byte-files'
import { linkObject } from './workspace-handoff-disk-entries'
import { workspaceTrees } from './workspace-handoff-git'
import { finishLfsFilesLeftAsPointers } from './workspace-handoff-lfs-recovery'
import {
  type CarryProgress,
  planSubmoduleCarries,
  type SubmoduleCarry,
  treeOf,
} from './workspace-handoff-submodule-carry'
import { takeBackHidden } from './workspace-handoff-submodule-hidden'
import { inspectSubmoduleCheckout, submoduleGit } from './workspace-handoff-submodule-state'
import { hashFiles } from './workspace-handoff-tree-files'
import { withFileSystem } from '../../platform/platform-file-errors'

/*
 * How far an interrupted apply got with each submodule is not recorded step by step: a record
 * written after a step would be one step behind whenever the app stopped between the two. It is
 * read from the submodule itself instead, against what the target had before, which is recorded.
 */

const GIT_FILE = '.git'

/** The trees a carry writes a submodule's files from: the commit's, and its snapshot's two. */
function treesOfCarry(carry: SubmoduleCarry) {
  const { head, seed } = carry.entry
  return [head, `${seed.commit}^`, seed.commit]
}

/** Every object the handoff could have written at each path: the commit's, and its snapshot's. */
async function objectsTheHandoffBrought(carry: SubmoduleCarry) {
  const { seed } = carry.entry
  const objects = new Map<string, Set<string>>()
  const listings = await Promise.all(
    [...treesOfCarry(carry), `${seed.commit}^2`].map((tree) =>
      submoduleGit(carry.folder, ['ls-tree', '-r', '-z', tree]),
    ),
  )
  for (const listed of listings) {
    // A tree that is not there yet was not checked out either.
    if (listed.code !== 0) continue
    for (const entry of listed.stdout.split('\0')) {
      const tab = entry.indexOf('\t')
      if (tab < 0) continue
      const name = entry.slice(tab + 1)
      const object = entry.slice(0, tab).split(' ').at(-1) ?? ''
      objects.set(name, (objects.get(name) ?? new Set()).add(object))
    }
  }
  return objects
}

/** The files and links under a submodule's folder, as paths from it, without its `.git`. */
async function filesOf(folder: string) {
  const path = platformPath()
  interface Found {
    readonly name: string
    readonly link: boolean
  }
  const noneFound: Found[] = []
  const files = await withFileSystem((fs) => {
    const walk = (parts: readonly string[]): Effect.Effect<Found[], PlatformError> =>
      fs.readDirectoryEntries(path.join(folder, ...parts)).pipe(
        Effect.flatMap((entries) =>
          Effect.forEach(
            entries,
            (entry) =>
              entry.type === 'Directory'
                ? walk([...parts, entry.name])
                : Effect.succeed([
                    { name: [...parts, entry.name].join('/'), link: entry.type === 'SymbolicLink' },
                  ]),
            { concurrency: 'unbounded' },
          ),
        ),
        Effect.map((found) => found.flat()),
      )
    return walk([])
  }).catch(() => noneFound)
  return files.filter((file) => file.name !== GIT_FILE)
}

/**
 * Throws unless everything in a checkout the apply created is what the handoff brought. Removing
 * it deletes its files and its repository, and since the app stopped a person may have written a
 * file or made a commit there.
 */
async function assertOnlyWhatTheHandoffBrought(carry: SubmoduleCarry) {
  const kept = new Error(
    `submodule ${carry.entry.path} holds files or commits the interrupted handoff did not bring.`,
  )
  const files = await filesOf(carry.folder)
  if (files.some((file) => file.name.includes('\n'))) throw kept
  const brought = await objectsTheHandoffBrought(carry)
  const plain = files.filter((file) => !file.link)
  const links = files.filter((file) => file.link)
  const names = plain.map((file) => file.name)
  // As Git stores each file, and as it is: the handoff keeps a file's own bytes where they differ.
  const [hashed, asItIs, linkObjects] = await Promise.all([
    names.length === 0 ? [] : hashFiles(carry.folder, names, { raw: false }),
    names.length === 0 ? [] : hashFiles(carry.folder, names, { raw: true }),
    Promise.all(
      links.map(async (file) =>
        linkObject(
          await withFileSystem((fs) => fs.readLink(platformPath().join(carry.folder, file.name))),
          carry.entry.seed.commit,
        ),
      ),
    ),
  ])
  const isBrought = (file: { readonly name: string }, index: number) => {
    const objects = brought.get(file.name)
    return objects?.has(hashed[index] ?? '') === true || objects?.has(asItIs[index] ?? '') === true
  }
  const foreign =
    plain.some((file, index) => !isBrought(file, index)) ||
    links.some((file, index) => !brought.get(file.name)?.has(linkObjects[index] ?? ''))
  if (foreign) throw kept
  if (!(await pathExists(carry.moduleDir))) return
  const { seed } = carry.entry
  const fetched = await submoduleGit(carry.moduleDir, ['cat-file', '-e', `${seed.commit}^{commit}`])
  // With the reflogs: a commit a person made and stepped back from is reached by nothing else.
  const own = await submoduleGit(carry.moduleDir, [
    ...['rev-list', '--all', '--reflog', '--max-count=1'],
    ...(fetched.code === 0 ? ['--not', seed.commit, '--remotes'] : []),
  ])
  if (own.code !== 0 || own.stdout.trim() !== '') throw kept
}

/** Whether the apply began a checkout the target did not have, and nothing else is in it. */
async function createdProgress(carry: SubmoduleCarry) {
  const [entries, repository] = await Promise.all([
    withFileSystem((fs) => fs.readDirectory(carry.folder)).catch(() => []),
    pathExists(carry.moduleDir),
  ])
  const created = entries.length > 0 || repository
  if (created) await assertOnlyWhatTheHandoffBrought(carry)
  return {
    carry,
    created,
    moved: false,
    index: false,
    worktree: false,
    hidden: false,
  } satisfies CarryProgress
}

/** Which whole steps the apply took in a checkout the target already had. */
async function existingProgress(
  carry: SubmoduleCarry,
  before: NonNullable<SubmoduleCarry['target']>,
  now: SubmoduleCarry['target'],
) {
  const untouched = now?.head === before.head && now.headRef === before.headRef && !now.dirty
  if (now === null || untouched) {
    return { carry, created: false, moved: false, index: false, worktree: false, hidden: false }
  }
  const { entry, folder } = carry
  const [trees, seedIndexTree, seedWorktreeTree] = await Promise.all([
    workspaceTrees(folder),
    treeOf(folder, `${entry.seed.commit}^`),
    treeOf(folder, entry.seed.commit),
  ])
  return {
    carry,
    created: false,
    moved: before.head !== entry.head,
    index: trees.indexTree === seedIndexTree,
    worktree: trees.worktreeTree === seedWorktreeTree,
    hidden: false,
  } satisfies CarryProgress
}

/**
 * The submodule carries of an interrupted apply, each with the checkout the target had before it
 * and how far the apply got, in the order the apply took them.
 */
export async function interruptedCarries(input: {
  readonly projectPath: string
  readonly workingPath: string
  readonly marker: ApplyMarker
}) {
  const planned = await planSubmoduleCarries({ ...input, snapshotRef: input.marker.snapshot })
  const [first] = planned
  if (first === undefined) return []
  // What is taken back here is the app's own work in each submodule: no hook of the person runs.
  return withoutPersonHooks(first.parentGitDir, () => progressOfEach(planned, input.marker))
}

function progressOfEach(planned: readonly SubmoduleCarry[], marker: ApplyMarker) {
  return Promise.all(
    planned.map(async (now) => {
      // A byte write that never finished in the submodule left its file there, not in the project.
      await removeLeftoverByteFiles({
        projectPath: now.folder,
        workingPath: now.folder,
        snapshotRef: now.entry.seed.commit,
      }).catch(() => undefined)
      const recorded = marker.submodules.find((entry) => entry.path === now.entry.path)
      if (recorded === undefined) {
        throw new Error(`submodule ${now.entry.path} is not in the record of that handoff.`)
      }
      if (recorded.target === null) return createdProgress({ ...now, target: null })
      const { hidden, lfsObjects, ...checkout } = recorded.target
      const before = { gitDir: now.target?.gitDir ?? now.moduleDir, ...checkout, dirty: false }
      const carry = {
        ...now,
        target: before,
        ...(hidden ? { hidden } : {}),
        ...(lfsObjects ? { lfsObjects } : {}),
      }
      // The flags and the edits Git is told not to look at come last in a carry and show in no
      // tree, so they are taken back first: the steps before them are then read from the trees.
      if (now.target !== null) {
        await takeBackHidden(carry)
        // A step cut short between Git's pointer and the file's bytes is finished before it is read.
        await finishLfsFilesLeftAsPointers({
          workingPath: now.folder,
          trees: [...(before.head ? [before.head] : []), ...treesOfCarry(now)],
          hiddenEdits: hidden?.edits ?? [],
        })
      }
      const progress: CarryProgress = await existingProgress(
        carry,
        before,
        await inspectSubmoduleCheckout(now.folder),
      )
      return progress
    }),
  )
}
