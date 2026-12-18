import { systemUptimeSeconds } from '../platform/platform-info'
import { parseJsonUnknown, safeDecodeUnknown, Schema, type SchemaType } from '@shared/schema'
import { isSameProcessRunning, ownProcessStart } from '../../services/git/process-start'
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
  /**
   * The process that wrote the record: its number, and when it started in milliseconds since
   * 1970. Each OpenWaggle installation and profile has a Session Host of its own (ADR 0030), so
   * two of them can hand off in one repository at once, and neither holds the other's lock.
   */
  writer: Schema.optionalKey(
    Schema.Struct({
      pid: Schema.Number,
      started: Schema.Number,
      /** When the system says the process started: with `pid`, one process and no other. */
      systemStart: Schema.optionalKey(Schema.String),
    }),
  ),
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
          /** Its index flags, and the files the apply gives an edit Git does not look at. */
          hidden: Schema.optionalKey(
            Schema.Struct({ flags: flagsSchema, edits: Schema.Array(Schema.String) }),
          ),
          /** The names of the LFS objects the apply copies into its repository. */
          lfsObjects: Schema.optionalKey(Schema.Array(Schema.String)),
        }),
      ),
    }),
  ),
})

export type ApplyMarker = SchemaType<typeof markerSchema>

const MILLISECONDS_PER_SECOND = 1000
/** A clock that was set, or a start read a moment late, moves a time by less than this. */
const CLOCK_SLACK_MS = 60_000
const PROCESS_STARTED = Date.now() - Math.round(process.uptime() * MILLISECONDS_PER_SECOND)

/**
 * Whether the apply that wrote a record may still be running, in another OpenWaggle process.
 * This process holds the repository's mutation lock, so an apply of its own is not. The process
 * with the writer's number decides, and only while it is the one that started when the writer
 * says it did: a program that got the number of an OpenWaggle that stopped is not it.
 *
 * A record without the system's word on that start has only the wall clock's: its writer is gone
 * when it started before the machine did, whoever has its number now. That is not asked of a
 * record that has the system's word. Both times are by the wall clock, and one that was set
 * forward since the writer started puts a running writer before the machine's start.
 */
export async function writerMayBeRunning(writer: ApplyMarker['writer']) {
  if (writer === undefined || writer.pid === process.pid) return false
  if (writer.systemStart !== undefined) return isSameProcessRunning(writer)
  const machineStarted = Date.now() - Math.round(systemUptimeSeconds() * MILLISECONDS_PER_SECOND)
  if (writer.started < machineStarted - CLOCK_SLACK_MS) return false
  return isSameProcessRunning(writer)
}

/**
 * Records that an apply of `snapshotRef` begins in `workingPath`: what the checkout is now, and
 * which submodules the apply carries into it. One at a time.
 */
export async function writeApplyMarker(input: {
  readonly projectPath: string
  readonly workingPath: string
  readonly snapshotRef: string
  readonly carries: readonly SubmoduleCarry[]
  readonly checkout: Omit<ApplyMarker, 'snapshot' | 'submodules' | 'writer'>
}) {
  const { workingPath } = input
  const systemStart = await ownProcessStart()
  const marker: ApplyMarker = {
    ...input.checkout,
    writer: {
      pid: process.pid,
      started: PROCESS_STARTED,
      ...(systemStart === null ? {} : { systemStart }),
    },
    snapshot: await requiredGit(
      input.projectPath,
      ['rev-parse', `${input.snapshotRef}^{commit}`],
      'Reading handoff snapshot',
    ),
    submodules: input.carries.map((carry) => ({
      path: carry.entry.path,
      target: carry.target && {
        head: carry.target.head,
        headRef: carry.target.headRef,
        ...(carry.hidden ? { hidden: carry.hidden } : {}),
        ...(carry.lfsObjects ? { lfsObjects: carry.lfsObjects } : {}),
      },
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

/** `tree <object>` and the first `parent <object>` of a commit, as `cat-file` prints it. */
const COMMIT_TREE = /^tree (?<object>[0-9a-f]+)$/mu
const COMMIT_FIRST_PARENT = /^parent (?<object>[0-9a-f]+)$/mu

function decodeMarker(message: string) {
  try {
    const decoded = safeDecodeUnknown(
      markerSchema,
      parseJsonUnknown(message.slice(APPLY_MARKER_SUBJECT.length)),
    )
    return decoded.success ? decoded.data : null
  } catch {
    return null
  }
}

/**
 * The record of the apply that began in `workingPath` and did not finish, or null. What its
 * commit says by its shape is read apart from its message: the commit the checkout was at (its
 * first parent) and the tree the checkout had (its tree). A record whose message this version
 * cannot read, as one a later version wrote, still says those two.
 */
export async function readApplyMarker(workingPath: string) {
  // A folder Git cannot be run in has no record; whoever reads it next says what is wrong with it.
  const found = await runGit(workingPath, [
    'rev-parse',
    '--verify',
    '--quiet',
    APPLY_MARKER_REF,
  ]).catch(() => null)
  if (found?.code !== 0) return null
  const read = await runGit(workingPath, ['cat-file', 'commit', found.stdout.trim()])
  const commit = read.code === 0 ? read.stdout : ''
  const headers = commit.slice(0, Math.max(commit.indexOf('\n\n'), 0))
  return {
    head: COMMIT_FIRST_PARENT.exec(headers)?.groups?.object ?? null,
    tree: COMMIT_TREE.exec(headers)?.groups?.object ?? null,
    /** What the message holds, or null when it cannot be read. */
    marker: decodeMarker(commit.slice(headers.length + '\n\n'.length)),
  }
}

/** The Git command that deletes the record of `workingPath`, for a person to run. */
export function dropRecordCommand(workingPath: string) {
  return `git -C "${workingPath}" update-ref -d ${APPLY_MARKER_REF}`
}

/** Deletes the record: the apply finished, or the checkout is back as it was before it. */
export async function clearApplyMarker(workingPath: string) {
  await requiredGit(
    workingPath,
    ['update-ref', '-d', APPLY_MARKER_REF],
    'Removing the record of the Workspace handoff apply',
  )
}
