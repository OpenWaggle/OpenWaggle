import { Schema } from '@shared/schema'
import type { ChangeRequestTarget } from '@shared/types/change-request-driver'
import type {
  ChangeRequestDiffFile,
  ChangeRequestDiffFiles,
  ChangeRequestFileChange,
  ChangeRequestFileContents,
  ChangeRequestFilePatch,
} from '@shared/types/change-request-hosted'
import { sectionPath } from '@shared/utils/git-patch-paths'
import { isBinarySection, patchSections } from '@shared/utils/turn-diff-parse'
import type { ChangeRequestFileInput } from '../../../ports/change-request-driver'
import { invalidFilePath } from '../change-request-driver-support'
import { driverFailure } from '../github-driver/github-driver-failure'
import { ok, pageNumberOf, repoPath, type SourceSession } from './source-driver-context'
import { pullPath, visiblePull } from './source-driver-reads'
import { FilesSchema, type SourceFiles } from './source-driver-schemas'

/*
 * A pull request's changed files, one file's patch and both sides of a file. Source answers the
 * whole file list in one reply and the whole patch in another, each with `truncated` when it cut
 * them; the file list is paged here, 100 files a page, as GitHub's is. Neither route takes a
 * commit, so the diff is always the request's current one.
 */

const FILES_PAGE = 100
/** One side of a file the driver reads: 5 MiB as GitHub's, which JSON escaping can double. */
const MAX_CONTENT_REPLY_BYTES = 10 * 1024 * 1024
const HUNK = /(?<=^|\n)@@/u

const CHANGES: ReadonlyMap<string, ChangeRequestFileChange> = new Map([
  ['added', 'added'],
  ['deleted', 'deleted'],
  ['removed', 'deleted'],
  ['renamed', 'renamed'],
  ['copied', 'copied'],
])

const DiffSchema = Schema.Struct({
  available: Schema.Boolean,
  unavailable: Schema.optionalKey(Schema.NullOr(Schema.String)),
  truncated: Schema.NullOr(Schema.Boolean),
  patch: Schema.NullOr(Schema.String),
})

/**
 * `GET /contents/{path}?ref=`. Live (27 Dec 2026) it answered a text file's `content` as plain text
 * with no `encoding`, and a binary file `binary: true` with `content: null`. The reference does
 * not say, so a reply marked `encoding: base64`, as GitHub's are, is decoded too.
 */
const ContentsSchema = Schema.Struct({
  binary: Schema.optionalKey(Schema.Boolean),
  truncated: Schema.optionalKey(Schema.Boolean),
  content: Schema.optionalKey(Schema.NullOr(Schema.String)),
  encoding: Schema.optionalKey(Schema.NullOr(Schema.String)),
})

function textOf(content: string, encoding: string | null | undefined) {
  if (encoding !== 'base64') return content
  const bytes = Uint8Array.from(atob(content.replaceAll(/\s/gu, '')), (char) => char.charCodeAt(0))
  return new TextDecoder().decode(bytes)
}

function unavailable(reason: string | null | undefined) {
  return driverFailure(
    'unknown',
    `TanStack Source has no diff of this pull request right now${reason === null || reason === undefined ? '.' : `: ${reason}`}`,
  )
}

async function readFiles(session: SourceSession, target: ChangeRequestTarget) {
  const stopped = await visiblePull(session, target)
  if (stopped !== null) return stopped
  const reply = await session.json({ path: `${pullPath(target)}/files`, schema: FilesSchema })
  if (!reply.ok) return reply
  const { available, files } = reply.value
  if (!available || files === null) return unavailable(reply.value.unavailable)
  return ok<SourceFiles & { readonly files: NonNullable<SourceFiles['files']> }>({
    ...reply.value,
    files,
  })
}

export async function readDiffFiles(
  session: SourceSession,
  target: ChangeRequestTarget,
  cursor: string | null,
) {
  const page = pageNumberOf(cursor)
  if (page === null) {
    return driverFailure('invalid-target', 'The file list cursor is not one this list gave out.')
  }
  const read = await readFiles(session, target)
  if (!read.ok) return read
  const start = page * FILES_PAGE
  const listed = read.value.files.slice(start, start + FILES_PAGE).map((file) => {
    const value: ChangeRequestDiffFile = {
      path: file.path,
      previousPath: file.oldPath ?? null,
      change: CHANGES.get(file.status) ?? 'modified',
      additions: file.additions ?? 0,
      deletions: file.deletions ?? 0,
    }
    return value
  })
  const files: ChangeRequestDiffFiles = {
    files: listed,
    nextCursor: start + FILES_PAGE < read.value.files.length ? String(page + 1) : null,
  }
  return ok(files)
}

/** A section's hunks, without its header: the shape GitHub gives a file's patch in. */
function hunksOf(section: string) {
  const start = section.search(HUNK)
  return start < 0 ? '' : section.slice(start).replace(/\n$/u, '')
}

export async function readFilePatch(
  session: SourceSession,
  target: ChangeRequestTarget,
  input: ChangeRequestFileInput,
) {
  const stopped = await visiblePull(session, target)
  if (stopped !== null) return stopped
  const reply = await session.json({ path: `${pullPath(target)}/diff`, schema: DiffSchema })
  if (!reply.ok) return reply
  const { available, patch, truncated } = reply.value
  if (!available || patch === null) return unavailable(reply.value.unavailable)
  const section = patchSections(patch).find(
    (entry) => sectionPath(entry.split('\n')) === input.path,
  )
  if (section === undefined) {
    return truncated === true
      ? driverFailure(
          'unknown',
          `${input.path} is past the part of the diff TanStack Source sent. Open the file on TanStack Source to see its patch.`,
        )
      : driverFailure('not-found', `The pull request does not change ${input.path}.`)
  }
  const hunks = hunksOf(section)
  const value: ChangeRequestFilePatch = {
    path: input.path,
    patch: hunks,
    // A binary file has no lines to show, and Source cuts a long patch at a section's end.
    truncated: isBinarySection(section) || (hunks === '' && truncated === true),
  }
  return ok(value)
}

function contentsPath(target: ChangeRequestTarget, path: string) {
  return `${repoPath(target.repository)}/contents/${path.split('/').map(encodeURIComponent).join('/')}`
}

/** A file at one commit, or null when it does not exist there. */
async function readContents(
  session: SourceSession,
  target: ChangeRequestTarget,
  path: string,
  ref: string,
) {
  const reply = await session.json({
    path: contentsPath(target, path),
    query: { ref },
    schema: ContentsSchema,
    maxBytes: MAX_CONTENT_REPLY_BYTES,
  })
  if (!reply.ok) return reply.code === 'not-found' ? ok(null) : reply
  const { binary, truncated, content, encoding } = reply.value
  if (binary === true || truncated === true || content === null || content === undefined) {
    return driverFailure('unknown', `${path} is binary or too large for TanStack Source to show.`)
  }
  return ok<string | null>(textOf(content, encoding))
}

/** Both sides of one file: the merge base the diff starts from, and the head. */
export async function readFileContents(
  session: SourceSession,
  target: ChangeRequestTarget,
  input: ChangeRequestFileInput,
) {
  const previousPath = input.previousPath ?? input.path
  const invalid = invalidFilePath(input.path) ?? invalidFilePath(previousPath)
  if (invalid !== null) return invalid
  const read = await readFiles(session, target)
  if (!read.ok) return read
  const { mergeBaseSha, headSha } = read.value
  if (mergeBaseSha === null || headSha === null) return unavailable(null)
  const oldContents = await readContents(session, target, previousPath, mergeBaseSha)
  if (!oldContents.ok) return oldContents
  const newContents = await readContents(session, target, input.path, headSha)
  if (!newContents.ok) return newContents
  const contents: ChangeRequestFileContents = {
    path: input.path,
    previousPath: input.previousPath ?? null,
    oldContents: oldContents.value,
    newContents: newContents.value,
  }
  return ok(contents)
}
