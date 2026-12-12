import { parseJsonUnknown, safeDecodeUnknown, Schema, type SchemaType } from '@shared/schema'
import { runGit } from './run-git'
import { nulSeparatedEntries, streamGit } from './stream-git'
import { UNREADABLE_NAME } from './unreadable-name'

/*
 * What a person told Git about single files of a checkout, which no tree holds: a new file Git
 * should show as added (`git add -N`), and a file Git should not look at (assume-unchanged) or
 * should not have on disk (skip-worktree, as a sparse checkout sets it). A snapshot records them
 * and the apply sets them in the target, so `git status` and `git diff` read there as they did.
 *
 * A file an ignore rule matches and nobody added is not carried, on purpose: a handoff must not
 * copy a `.env` or a `node_modules` to another checkout by surprise.
 */

const flagsSchema = Schema.Struct({
  intentToAdd: Schema.Array(Schema.String),
  assumeUnchanged: Schema.Array(Schema.String),
  skipWorktree: Schema.Array(Schema.String),
})
const recordSchema = Schema.Struct({ flags: flagsSchema })

export type IndexFlags = SchemaType<typeof flagsSchema>

/** The mark `git ls-files -v` puts before a path: lowercase for assume-unchanged, `S` for skip. */
const ASSUMED_UNCHANGED = /^[a-z]$/u
const SKIPPED = /^[Ss]$/u
/** A name that is not valid UTF-8 was read with this in place of its bytes, and cannot be named. */

function readFailure(what: string, stderr: string) {
  return new Error(`Reading the ${what} failed: ${stderr.trim() || 'Git returned an error.'}`)
}

/** The flags of the checkout's index, each list in Git's order. */
export async function readIndexFlags(workingPath: string) {
  const intentToAdd: string[] = []
  const assumeUnchanged: string[] = []
  const skipWorktree: string[] = []
  const marked = nulSeparatedEntries((entry) => {
    const mark = entry.charAt(0)
    const name = entry.slice('H '.length)
    if (name.includes(UNREADABLE_NAME)) return
    if (ASSUMED_UNCHANGED.test(mark)) assumeUnchanged.push(name)
    if (SKIPPED.test(mark)) skipWorktree.push(name)
  })
  const listed = await streamGit(workingPath, ['ls-files', '-z', '-v'], (chunk) =>
    marked.push(chunk),
  )
  marked.end()
  if (listed.code !== 0) throw readFailure('index flags', listed.stderr)
  // The only file the index holds as added and the files do not: one named with `git add -N`.
  const intended = nulSeparatedEntries((name) => {
    if (!name.includes(UNREADABLE_NAME)) intentToAdd.push(name)
  })
  const added = await streamGit(
    workingPath,
    ['diff-files', '-z', '--name-only', '--diff-filter=A', '--ignore-submodules=all'],
    (chunk) => intended.push(chunk),
  )
  intended.end()
  if (added.code !== 0) throw readFailure('files marked to be added', added.stderr)
  const read: IndexFlags = { intentToAdd, assumeUnchanged, skipWorktree }
  return read
}

function sameList(left: readonly string[], right: readonly string[]) {
  return left.length === right.length && left.every((name, index) => name === right[index])
}

export function sameIndexFlags(left: IndexFlags, right: IndexFlags) {
  return (
    sameList(left.intentToAdd, right.intentToAdd) &&
    sameList(left.assumeUnchanged, right.assumeUnchanged) &&
    sameList(left.skipWorktree, right.skipWorktree)
  )
}

/** The message body that records `flags` with a snapshot. */
export function indexFlagsRecord(flags: IndexFlags) {
  return JSON.stringify({ flags })
}

/** The flags a snapshot records, or null for one taken before they were recorded. */
export async function readSnapshotIndexFlags(projectPath: string, snapshot: string) {
  const pieces: Buffer[] = []
  // The commit that keeps the files' bytes holds the flags; its message can be long.
  const read = await streamGit(projectPath, ['cat-file', 'commit', `${snapshot}^2`], (chunk) =>
    pieces.push(chunk),
  )
  if (read.code !== 0) return null
  const commit = Buffer.concat(pieces).toString('utf8')
  const message = commit.slice(commit.indexOf('\n\n') + '\n\n'.length)
  const bodyStart = message.indexOf('\n\n')
  if (bodyStart < 0) return null
  try {
    const decoded = safeDecodeUnknown(recordSchema, parseJsonUnknown(message.slice(bodyStart)))
    return decoded.success ? decoded.data.flags : null
  } catch {
    return null
  }
}

function without(names: readonly string[], others: readonly string[]) {
  const excluded = new Set(others)
  return names.filter((name) => !excluded.has(name))
}

async function updateIndex(workingPath: string, option: string, names: readonly string[]) {
  if (names.length === 0) return
  const updated = await runGit(workingPath, ['update-index', option, '-z', '--stdin'], {
    input: `${names.join('\0')}\0`,
  })
  if (updated.code !== 0) throw readFailure(`index, to set ${option},`, updated.stderr)
}

async function markToBeAdded(workingPath: string, names: readonly string[]) {
  if (names.length === 0) return
  const added = await runGit(
    workingPath,
    // Each name is a file's, whatever it holds; --force adds one an ignore rule matches.
    ['add', '--intent-to-add', '--force', '--pathspec-from-file=-', '--pathspec-file-nul'],
    { env: { GIT_LITERAL_PATHSPECS: '1' }, input: `${names.join('\0')}\0` },
  )
  if (added.code !== 0) throw readFailure('index, to mark new files,', added.stderr)
}

/** Brings the index of `workingPath`, which has the flags `from`, to the flags `to`. */
export async function setIndexFlags(workingPath: string, from: IndexFlags, to: IndexFlags) {
  if (sameIndexFlags(from, to)) return
  const top = await runGit(workingPath, ['rev-parse', '--show-toplevel'])
  if (top.code !== 0) throw readFailure('checkout', top.stderr)
  const root = top.stdout.trim()
  await updateIndex(root, '--force-remove', without(from.intentToAdd, to.intentToAdd))
  await markToBeAdded(root, without(to.intentToAdd, from.intentToAdd))
  await updateIndex(
    root,
    '--no-assume-unchanged',
    without(from.assumeUnchanged, to.assumeUnchanged),
  )
  await updateIndex(root, '--assume-unchanged', without(to.assumeUnchanged, from.assumeUnchanged))
  await updateIndex(root, '--no-skip-worktree', without(from.skipWorktree, to.skipWorktree))
  await updateIndex(root, '--skip-worktree', without(to.skipWorktree, from.skipWorktree))
}

/** The flags a checkout has and the ones a snapshot wants it to have. */
export interface IndexFlagsPlan {
  readonly before: IndexFlags
  readonly wanted: IndexFlags
}

/** What bringing `workingPath` to a snapshot's flags takes; null when the snapshot records none. */
export async function planIndexFlags(input: {
  readonly projectPath: string
  readonly workingPath: string
  readonly snapshotRef: string
}) {
  const wanted = await readSnapshotIndexFlags(input.projectPath, input.snapshotRef)
  if (wanted === null) return null
  const plan: IndexFlagsPlan = { before: await readIndexFlags(input.workingPath), wanted }
  return plan
}

export function indexFlagsInPlace(plan: IndexFlagsPlan | null) {
  return plan === null || sameIndexFlags(plan.before, plan.wanted)
}

/** Whether the checkout now has the flags `plan` wants. */
export async function indexFlagsSet(workingPath: string, plan: IndexFlagsPlan | null) {
  return plan === null || sameIndexFlags(await readIndexFlags(workingPath), plan.wanted)
}
