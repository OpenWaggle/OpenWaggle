import { Schema } from '@shared/schema'
import type { ChangeRequestTarget } from '@shared/types/change-request-driver'
import type {
  ChangeRequestDiffFiles,
  ChangeRequestFileContents,
} from '@shared/types/change-request-hosted'
import type { ChangeRequestFileInput } from '../../../ports/change-request-driver'
import { type GitlabApi, mergeRequestPath } from './gitlab-api-client'
import { gitlabFailure } from './gitlab-api-failure'
import {
  mergeRequestOf,
  mergeRequestQuery,
  mergeRequestReply,
  mergeRequestVariables,
  ok,
  onRequest,
  projectNotFound,
} from './gitlab-driver-context'
import {
  DiffEntrySchema,
  fileNotInDiff,
  foreignCursor,
  isWithheld,
  type LineCounts,
  matchesFile,
  pageOfCursor,
  toDiffFile,
  toPatch,
} from './gitlab-driver-diffs'
import { fullPathOf } from './gitlab-driver-schemas'

/*
 * The request's changes at its current head: REST `merge_requests/:iid/diffs`, 100 files a page
 * (GitLab 15.7 or later). A page cursor is its number. One file's patch walks the pages until it
 * finds the file. Both sides of a file come from GraphQL `repository.blobs` at the request's base
 * and head.
 */

const FILES_PAGE = 100
const MAX_FILE_PAGES = 30

const DiffPage = Schema.Array(DiffEntrySchema)

function readDiffPage(api: GitlabApi, target: ChangeRequestTarget, page: number) {
  return api.rest(
    {
      path: `${mergeRequestPath(target.repository, target.number)}/diffs`,
      query: { page, per_page: FILES_PAGE },
    },
    DiffPage,
  )
}

const DiffStatsReply = mergeRequestReply(
  Schema.Struct({
    diffStats: Schema.NullOr(
      Schema.Array(
        Schema.Struct({ path: Schema.String, additions: Schema.Number, deletions: Schema.Number }),
      ),
    ),
  }),
)

/** GitLab's own counts per path, read only when a page holds a diff it withheld. */
async function withheldCounts(api: GitlabApi, target: ChangeRequestTarget) {
  const reply = await api.graphql({
    query: mergeRequestQuery('diffStats { path additions deletions }'),
    variables: mergeRequestVariables(target),
    schema: DiffStatsReply,
  })
  if (!reply.ok) return reply
  const request = mergeRequestOf(target, reply.value)
  if (!request.ok) return request
  const counts = new Map<string, LineCounts>(
    (request.value.diffStats ?? []).map((entry) => [entry.path, entry]),
  )
  return ok(counts)
}

export async function readDiffFiles(
  api: GitlabApi,
  target: ChangeRequestTarget,
  cursor: string | null,
) {
  const page = pageOfCursor(cursor)
  if (page === null || page > MAX_FILE_PAGES) return foreignCursor()
  const reply = onRequest(target, await readDiffPage(api, target, page))
  if (!reply.ok) return reply
  let counted: ReadonlyMap<string, LineCounts> = new Map()
  if (reply.value.some(isWithheld)) {
    const counts = await withheldCounts(api, target)
    if (!counts.ok) return counts
    counted = counts.value
  }
  const more = reply.nextPage !== null && page < MAX_FILE_PAGES
  const files: ChangeRequestDiffFiles = {
    files: reply.value.map((entry) => toDiffFile(entry, counted)),
    nextCursor: more ? String(page + 1) : null,
  }
  return ok(files)
}

export async function readFilePatch(
  api: GitlabApi,
  target: ChangeRequestTarget,
  input: ChangeRequestFileInput,
) {
  for (let page = 1; page <= MAX_FILE_PAGES; page += 1) {
    const reply = onRequest(target, await readDiffPage(api, target, page))
    if (!reply.ok) return reply
    const entry = reply.value.find((candidate) => matchesFile(candidate, input))
    if (entry !== undefined) return ok(toPatch(entry))
    if (reply.nextPage === null) break
  }
  return fileNotInDiff(input.path, `merge request !${target.number}`)
}

const RefsReply = mergeRequestReply(
  Schema.Struct({
    diffRefs: Schema.NullOr(
      Schema.Struct({ baseSha: Schema.NullOr(Schema.String), headSha: Schema.String }),
    ),
  }),
)

const Blobs = Schema.Struct({
  nodes: Schema.NullOr(
    Schema.Array(
      Schema.NullOr(
        Schema.Struct({ path: Schema.String, rawTextBlob: Schema.NullOr(Schema.String) }),
      ),
    ),
  ),
})

const BlobsReply = Schema.Struct({
  project: Schema.NullOr(
    Schema.Struct({ repository: Schema.NullOr(Schema.Struct({ old: Blobs, new: Blobs })) }),
  ),
})

const BLOBS_QUERY = `query FileSides($fullPath: ID!, $oldPath: String!, $oldRef: String!, $newPath: String!, $newRef: String!) {
  project(fullPath: $fullPath) {
    repository {
      old: blobs(paths: [$oldPath], ref: $oldRef) { nodes { path rawTextBlob } }
      new: blobs(paths: [$newPath], ref: $newRef) { nodes { path rawTextBlob } }
    }
  }
}`

type BlobSide = typeof Blobs.Type

/** One side's text: null when the file does not exist there; a failure when GitLab gives no text. */
function sideOf(side: BlobSide, path: string) {
  const blob = (side.nodes ?? []).find((node) => node?.path === path) ?? null
  if (blob === null) return ok<string | null>(null)
  if (blob.rawTextBlob === null) {
    return gitlabFailure(
      'rejected',
      `GitLab gives no text for ${path}: it is binary or too large to show.`,
    )
  }
  return ok<string | null>(blob.rawTextBlob)
}

export async function readFileContents(
  api: GitlabApi,
  target: ChangeRequestTarget,
  input: ChangeRequestFileInput,
) {
  const refs = await api.graphql({
    query: mergeRequestQuery('diffRefs { baseSha headSha }'),
    variables: mergeRequestVariables(target),
    schema: RefsReply,
  })
  if (!refs.ok) return refs
  const request = mergeRequestOf(target, refs.value)
  if (!request.ok) return request
  const diffRefs = request.value.diffRefs
  const baseSha = diffRefs?.baseSha ?? null
  if (diffRefs === null || baseSha === null) {
    return gitlabFailure(
      'unknown',
      `GitLab has not worked out the diff of merge request !${target.number} yet.`,
    )
  }
  const previousPath = input.previousPath ?? input.path
  const reply = await api.graphql({
    query: BLOBS_QUERY,
    variables: {
      fullPath: fullPathOf(target.repository),
      oldPath: previousPath,
      oldRef: baseSha,
      newPath: input.path,
      newRef: diffRefs.headSha,
    },
    schema: BlobsReply,
  })
  if (!reply.ok) return reply
  const repository = reply.value.project?.repository ?? null
  if (repository === null) return projectNotFound(target.repository)
  const oldSide = sideOf(repository.old, previousPath)
  if (!oldSide.ok) return oldSide
  const newSide = sideOf(repository.new, input.path)
  if (!newSide.ok) return newSide
  const contents: ChangeRequestFileContents = {
    path: input.path,
    previousPath: input.previousPath ?? null,
    oldContents: oldSide.value,
    newContents: newSide.value,
  }
  return ok(contents)
}
