import { Schema, type SchemaType } from '@shared/schema'
import type { ChangeRequestOutcome, ChangeRequestTarget } from '@shared/types/change-request-driver'
import type {
  ChangeRequestDiffFile,
  ChangeRequestDiffFiles,
  ChangeRequestFileChange,
  ChangeRequestFileContents,
  ChangeRequestFilePatch,
} from '@shared/types/change-request-hosted'
import type { ChangeRequestFileInput } from '../../../ports/change-request-driver'
import { type GithubSession, ok, repoPath } from './github-driver-context'
import { invalidFilePath } from '../change-request-driver-support'
import { driverFailure } from '../change-request-driver-support'

/*
 * A pull request's changed files, one file's patch and both sides of a file, over REST: GraphQL
 * has no patches. GitHub lists at most 3000 files, 100 a page; a page cursor is its number.
 */

const FILES_PAGE = 100
/** 3000 files, GitHub's own limit for a pull request's file list. */
const MAX_FILE_PAGES = 30
/**
 * Pages a patch lookup reads: every page carries every file's patch, so looking one file up past
 * the first 1000 would download all the patches before it.
 */
const MAX_PATCH_PAGES = 10
const MAX_CONTENT_BYTES = 5 * 1024 * 1024
const RAW = 'application/vnd.github.raw+json'

export const FileSchema = Schema.Struct({
  filename: Schema.String,
  previous_filename: Schema.optionalKey(Schema.String),
  status: Schema.String,
  additions: Schema.Number,
  deletions: Schema.Number,
  patch: Schema.optionalKey(Schema.String),
})
type GithubFile = SchemaType<typeof FileSchema>
const FilesSchema = Schema.Array(FileSchema)

const CHANGES: ReadonlyMap<string, ChangeRequestFileChange> = new Map([
  ['added', 'added'],
  ['removed', 'deleted'],
  ['renamed', 'renamed'],
  ['copied', 'copied'],
])

export function toDiffFile(file: GithubFile) {
  const value: ChangeRequestDiffFile = {
    path: file.filename,
    previousPath: file.previous_filename ?? null,
    change: CHANGES.get(file.status) ?? 'modified',
    additions: file.additions,
    deletions: file.deletions,
  }
  return value
}

function hasNextPage(link: string | null) {
  return link !== null && /rel="next"/u.test(link)
}

async function readFilesPage(session: GithubSession, target: ChangeRequestTarget, page: number) {
  return session.rest({
    path: `${repoPath(target.repository)}/pulls/${target.number}/files`,
    query: { per_page: FILES_PAGE, page },
    schema: FilesSchema,
  })
}

function pageOf(cursor: string | null) {
  if (cursor === null) return 1
  const page = Number(cursor)
  return Number.isSafeInteger(page) && page >= 1 && page <= MAX_FILE_PAGES ? page : null
}

export async function readDiffFiles(
  session: GithubSession,
  target: ChangeRequestTarget,
  cursor: string | null,
) {
  const page = pageOf(cursor)
  if (page === null) {
    return driverFailure('invalid-target', 'The file list cursor is not one this list gave out.')
  }
  const reply = await readFilesPage(session, target, page)
  if (!reply.ok) return reply
  const more = hasNextPage(reply.value.link) && page < MAX_FILE_PAGES
  const files: ChangeRequestDiffFiles = {
    files: reply.value.data.map(toDiffFile),
    nextCursor: more ? String(page + 1) : null,
  }
  return ok(files)
}

/**
 * One file's patch, found by paging the file list until the file turns up, for at most
 * `MAX_PATCH_PAGES` pages. GitHub leaves out a patch too large to show.
 */
export async function readFilePatch(
  session: GithubSession,
  target: ChangeRequestTarget,
  input: ChangeRequestFileInput,
) {
  for (let page = 1; page <= MAX_PATCH_PAGES; page++) {
    const reply = await readFilesPage(session, target, page)
    if (!reply.ok) return reply
    const file = reply.value.data.find((entry) => entry.filename === input.path)
    if (file !== undefined) {
      const patch: ChangeRequestFilePatch = {
        path: file.filename,
        patch: file.patch ?? '',
        truncated: file.patch === undefined,
      }
      const outcome: ChangeRequestOutcome<ChangeRequestFilePatch> = ok(patch)
      return outcome
    }
    if (!hasNextPage(reply.value.link)) {
      return driverFailure('not-found', `The pull request does not change ${input.path}.`)
    }
  }
  const files = MAX_PATCH_PAGES * FILES_PAGE
  return driverFailure(
    'unknown',
    `${input.path} is not among the first ${files} changed files, and OpenWaggle reads patches from those only. Open the file on GitHub to see its patch.`,
  )
}

const PullSchema = Schema.Struct({
  head: Schema.Struct({ sha: Schema.String }),
  base: Schema.Struct({ sha: Schema.String }),
})
const CompareSchema = Schema.Struct({ merge_base_commit: Schema.Struct({ sha: Schema.String }) })

/** The commits a diff compares: the merge base, as GitHub's diff does, and the head. */
async function diffCommits(session: GithubSession, target: ChangeRequestTarget) {
  const pull = await session.rest({
    path: `${repoPath(target.repository)}/pulls/${target.number}`,
    schema: PullSchema,
  })
  if (!pull.ok) return pull
  const { head, base } = pull.value.data
  const compare = await session.rest({
    path: `${repoPath(target.repository)}/compare/${base.sha}...${head.sha}`,
    query: { per_page: 1 },
    schema: CompareSchema,
  })
  if (!compare.ok) return compare
  return ok({ base: compare.value.data.merge_base_commit.sha, head: head.sha })
}

/** `readFileContents` refuses a path with an empty, `.` or `..` part before this builds it. */
function contentsPath(target: ChangeRequestTarget, path: string) {
  const escaped = path.split('/').map(encodeURIComponent).join('/')
  return `${repoPath(target.repository)}/contents/${escaped}`
}

/** A file at one commit, or null when it does not exist there. */
async function readContents(
  session: GithubSession,
  target: ChangeRequestTarget,
  path: string,
  ref: string,
) {
  // A pull request's commits are readable from its base repository, fork or not.
  const reply = await session.restText({
    path: contentsPath(target, path),
    query: { ref },
    accept: RAW,
    maxBytes: MAX_CONTENT_BYTES,
  })
  if (!reply.ok) return reply.code === 'not-found' ? ok(null) : reply
  if (reply.value.truncated) {
    return driverFailure('unknown', `${path} is larger than OpenWaggle reads (5 MiB).`)
  }
  return ok(reply.value.text)
}

export async function readFileContents(
  session: GithubSession,
  target: ChangeRequestTarget,
  input: ChangeRequestFileInput,
) {
  const previousPath = input.previousPath ?? input.path
  const invalid = invalidFilePath(input.path) ?? invalidFilePath(previousPath)
  if (invalid !== null) return invalid
  const commits = await diffCommits(session, target)
  if (!commits.ok) return commits
  const oldContents = await readContents(session, target, previousPath, commits.value.base)
  if (!oldContents.ok) return oldContents
  const newContents = await readContents(session, target, input.path, commits.value.head)
  if (!newContents.ok) return newContents
  const contents: ChangeRequestFileContents = {
    path: input.path,
    previousPath: input.previousPath ?? null,
    oldContents: oldContents.value,
    newContents: newContents.value,
  }
  return ok(contents)
}
