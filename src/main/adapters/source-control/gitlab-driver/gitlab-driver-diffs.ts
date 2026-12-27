import { Schema, type SchemaType } from '@shared/schema'
import type {
  ChangeRequestDiffFile,
  ChangeRequestFileChange,
  ChangeRequestFilePatch,
} from '@shared/types/change-request-hosted'
import type { ChangeRequestFileInput } from '../../../ports/change-request-driver'
import { gitlabFailure } from './gitlab-api-failure'

/*
 * GitLab's diff entries, from a merge request's `diffs` pages or one of its versions. GitLab gives
 * no line counts per file, so they are counted from the hunks; a diff GitLab withheld for size
 * (`too_large` or `collapsed` with no text) is counted from its `diffStats` instead.
 */

export const DiffEntrySchema = Schema.Struct({
  old_path: Schema.String,
  new_path: Schema.String,
  new_file: Schema.Boolean,
  renamed_file: Schema.Boolean,
  deleted_file: Schema.Boolean,
  diff: Schema.NullOr(Schema.String),
  too_large: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  collapsed: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
})

export type GitlabDiffEntry = SchemaType<typeof DiffEntrySchema>

export interface LineCounts {
  readonly additions: number
  readonly deletions: number
}

/**
 * Git's one line for a binary file, "Binary files a/x and b/x differ", which GitLab gives as the
 * diff text (GitLab 19.6): a text with no hunk, so no lines to show.
 */
function isBinaryNote(diff: string | null) {
  return diff !== null && diff !== '' && !diff.startsWith('@@')
}

/** True when GitLab left the patch out: for size, because it collapsed it, or as binary. */
export function isWithheld(entry: GitlabDiffEntry) {
  return (
    entry.too_large === true ||
    ((entry.diff ?? '') === '' && entry.collapsed === true) ||
    isBinaryNote(entry.diff)
  )
}

/** Changed lines inside hunks. GitLab's diff text starts at the first `@@`, with no file header. */
export function countLines(diff: string) {
  let additions = 0
  let deletions = 0
  let inHunk = false
  for (const line of diff.split('\n')) {
    if (line.startsWith('@@')) inHunk = true
    if (inHunk && line.startsWith('+')) additions += 1
    if (inHunk && line.startsWith('-')) deletions += 1
  }
  const counts: LineCounts = { additions, deletions }
  return counts
}

function changeOf(entry: GitlabDiffEntry) {
  let change: ChangeRequestFileChange = 'modified'
  if (entry.renamed_file) change = 'renamed'
  if (entry.new_file) change = 'added'
  if (entry.deleted_file) change = 'deleted'
  return change
}

/** `counted` gives GitLab's own counts for a withheld diff, by path. */
export function toDiffFile(entry: GitlabDiffEntry, counted: ReadonlyMap<string, LineCounts>) {
  const counts = isWithheld(entry)
    ? (counted.get(entry.new_path) ?? { additions: 0, deletions: 0 })
    : countLines(entry.diff ?? '')
  const file: ChangeRequestDiffFile = {
    path: entry.new_path,
    previousPath: entry.renamed_file ? entry.old_path : null,
    change: changeOf(entry),
    ...counts,
  }
  return file
}

export function matchesFile(entry: GitlabDiffEntry, input: ChangeRequestFileInput) {
  if (entry.new_path === input.path) return true
  return input.previousPath !== undefined && entry.old_path === input.previousPath
}

export function toPatch(entry: GitlabDiffEntry) {
  const patch: ChangeRequestFilePatch = {
    path: entry.new_path,
    // A withheld patch is empty, as GitHub leaves one out, so the window says why it has no lines.
    patch: isWithheld(entry) ? '' : (entry.diff ?? ''),
    truncated: isWithheld(entry),
  }
  return patch
}

export function fileNotInDiff(path: string, where: string) {
  return gitlabFailure('not-found', `${path} is not among the files ${where} changes.`)
}

const MAX_CURSOR_PAGE = 1000

/** A page cursor this driver gave out (a page number from 1), or null for one it did not. */
export function pageOfCursor(cursor: string | null) {
  if (cursor === null) return 1
  const page = Number(cursor)
  return Number.isSafeInteger(page) && page >= 1 && page <= MAX_CURSOR_PAGE ? page : null
}

export function foreignCursor() {
  return gitlabFailure('invalid-target', 'The file list cursor is not one this list gave out.')
}
