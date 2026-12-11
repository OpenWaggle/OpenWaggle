import { parseJsonUnknown, safeDecodeUnknown, Schema, type SchemaType } from '@shared/schema'
import { runGit } from './run-git'
import { requiredGit, snapshotCommit, ZERO_OBJECT_ID } from './workspace-handoff-git'
import type { SubmoduleCarry } from './workspace-handoff-submodule-carry'

/*
 * The record of a handoff apply that is under way in a checkout. It is written before the apply's
 * first write and deleted after its last, so one that is found when no apply runs is of an apply
 * that never finished: the app quit, or the machine went to sleep and never came back to it.
 *
 * It is a ref of the checkout itself (Git keeps `refs/worktree/` per checkout), so whatever opens
 * the checkout next finds it without knowing which handoff wrote it, and removing the worktree
 * removes it. The commit it names keeps what the undo needs: its tree is the checkout's tree
 * before the apply, its parents are the checkout's HEAD and the handoff's snapshot, which
 * therefore outlives its own ref, and its message holds the rest.
 */

const APPLY_MARKER_REF = 'refs/worktree/openwaggle/handoff-apply'
const APPLY_MARKER_SUBJECT = 'openwaggle-workspace-handoff-apply'

const flagsSchema = Schema.Struct({
  intentToAdd: Schema.Array(Schema.String),
  assumeUnchanged: Schema.Array(Schema.String),
  skipWorktree: Schema.Array(Schema.String),
})

const markerSchema = Schema.Struct({
  /** The commit the checkout was at. */
  head: Schema.String,
  /** The handoff's snapshot commit. */
  snapshot: Schema.String,
  /** The checkout's index tree and the tree of its files before the apply. */
  indexTree: Schema.String,
  worktreeTree: Schema.String,
  /** The checkout's index flags before the apply; null when the handoff sets none. */
  flags: Schema.NullOr(flagsSchema),
  /** The folders the apply writes into that held nothing before it. */
  emptyFolders: Schema.Array(Schema.String),
  /** The files the apply gives bytes that no tree holds: edits Git is told not to look at. */
  hiddenEdits: Schema.Array(Schema.String),
  /** Each submodule the handoff carries, with the checkout the target had of it, or null. */
  submodules: Schema.Array(
    Schema.Struct({
      path: Schema.String,
      target: Schema.NullOr(
        Schema.Struct({
          head: Schema.NullOr(Schema.String),
          headRef: Schema.NullOr(Schema.String),
        }),
      ),
    }),
  ),
})

export type ApplyMarker = SchemaType<typeof markerSchema>

/**
 * Records that an apply of `snapshotRef` begins in `workingPath`: what the checkout is now, and
 * which submodules the apply carries into it. One at a time.
 */
export async function writeApplyMarker(input: {
  readonly projectPath: string
  readonly workingPath: string
  readonly snapshotRef: string
  readonly carries: readonly SubmoduleCarry[]
  readonly checkout: Omit<ApplyMarker, 'snapshot' | 'submodules'>
}) {
  const { workingPath } = input
  const marker: ApplyMarker = {
    ...input.checkout,
    snapshot: await requiredGit(
      input.projectPath,
      ['rev-parse', `${input.snapshotRef}^{commit}`],
      'Reading handoff snapshot',
    ),
    submodules: input.carries.map((carry) => ({
      path: carry.entry.path,
      target: carry.target && { head: carry.target.head, headRef: carry.target.headRef },
    })),
  }
  const commit = await snapshotCommit({
    workingPath,
    tree: marker.worktreeTree,
    parents: [marker.head, marker.snapshot],
    message: `${APPLY_MARKER_SUBJECT}\n\n${JSON.stringify(marker)}`,
    operation: 'Recording the start of the Workspace handoff apply',
  })
  await requiredGit(
    workingPath,
    ['update-ref', APPLY_MARKER_REF, commit, ZERO_OBJECT_ID],
    'Recording the start of the Workspace handoff apply',
  )
}

/** The record of the apply that began in `workingPath` and did not finish, or null. */
export async function readApplyMarker(workingPath: string) {
  // A folder Git cannot be run in has no record; whoever reads it next says what is wrong with it.
  const found = await runGit(workingPath, [
    'rev-parse',
    '--verify',
    '--quiet',
    APPLY_MARKER_REF,
  ]).catch(() => null)
  if (found?.code !== 0) return null
  const commit = await requiredGit(
    workingPath,
    ['cat-file', 'commit', found.stdout.trim()],
    'Reading the record of an interrupted Workspace handoff',
  )
  const message = commit.slice(commit.indexOf('\n\n') + '\n\n'.length)
  const decoded = safeDecodeUnknown(
    markerSchema,
    parseJsonUnknown(message.slice(APPLY_MARKER_SUBJECT.length)),
  )
  if (!decoded.success) {
    throw new Error('The record of an interrupted Workspace handoff cannot be read.')
  }
  return decoded.data
}

/** Deletes the record: the apply finished, or the checkout is back as it was before it. */
export async function clearApplyMarker(workingPath: string) {
  await requiredGit(
    workingPath,
    ['update-ref', '-d', APPLY_MARKER_REF],
    'Removing the record of the Workspace handoff apply',
  )
}
