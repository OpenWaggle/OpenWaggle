import { Schema } from '@shared/schema'
import type {
  ChangeRequestReviewCommentDraft,
  ChangeRequestReviewInput,
} from '@shared/types/change-request-conversation'
import type { ChangeRequestFailure, ChangeRequestTarget } from '@shared/types/change-request-driver'
import type { JsonObject } from '@shared/types/json'
import { type GitlabApi, mergeRequestPath } from './gitlab-api-client'
import { gitlabFailure } from './gitlab-api-failure'
import { lineRangeOf, otherSideLine } from './gitlab-diff-line'
import {
  mergeRequestOf,
  mergeRequestQuery,
  mergeRequestReply,
  mergeRequestVariables,
  ok,
  onRequest,
} from './gitlab-driver-context'
import { DiffEntrySchema, type GitlabDiffEntry } from './gitlab-driver-diffs'
import { restWrite } from './gitlab-driver-mutation'
import { postDrafts } from './gitlab-driver-review-drafts'

/*
 * A review on GitLab. Line comments go out as draft notes on the version the person read (its
 * head is the review's pin), then are published by id (`gitlab-driver-review-drafts.ts`).
 * An approval is a separate call pinned to the same head, and it comes last. So that a moved head
 * cannot leave comments published and the approval refused, a pinned approval first checks that
 * the pin is still the head and answers head-moved with nothing written: the versions read does it
 * when there are line comments (the pinned version must be the newest), a read of the head when
 * there is a body alone. GitLab takes no "request changes" verdict here; `comment` and `approve`
 * are the verdicts declared.
 *
 * Calls: a body alone is one; an approval adds one, and one more read when it also has a body
 * alone; line comments add the versions, the pinned version, and one draft and one publish per
 * comment and for a body: 2 + 2 × (N + 1 when there is a body), and an approval's one.
 */

const HTTP_CONFLICT_SENTENCE = /sha does not match|head of source branch/iu
const APPROVAL_MOVED =
  'New commits arrived since the review was written, so GitLab did not approve it and nothing was posted.'
const VERSIONS_PAGE = 100

const VersionsSchema = Schema.Array(
  Schema.Struct({
    id: Schema.Number,
    head_commit_sha: Schema.String,
    base_commit_sha: Schema.String,
    start_commit_sha: Schema.String,
  }),
)

const VersionSchema = Schema.Struct({ diffs: Schema.Array(DiffEntrySchema) })

type Version = (typeof VersionsSchema.Type)[number]

/**
 * The pinned version and its diffs, or `head-moved` when GitLab keeps no version at the pin, or,
 * when `newest` (an approval), when a newer version exists.
 */
async function pinnedVersion(
  api: GitlabApi,
  target: ChangeRequestTarget,
  head: string,
  newest: boolean,
) {
  const path = `${mergeRequestPath(target.repository, target.number)}/versions`
  const versions = onRequest(
    target,
    await api.rest({ path, query: { per_page: VERSIONS_PAGE } }, VersionsSchema),
  )
  if (!versions.ok) return versions
  const version = versions.value.find((entry) => entry.head_commit_sha === head)
  const latest = Math.max(...versions.value.map((entry) => entry.id))
  if (version !== undefined && newest && version.id !== latest) {
    return gitlabFailure('head-moved', APPROVAL_MOVED)
  }
  if (version === undefined) {
    return gitlabFailure(
      'head-moved',
      'The merge request has no version at the head these comments were written on. Read it again and write the comments on its current diff.',
    )
  }
  const read = onRequest(target, await api.rest({ path: `${path}/${version.id}` }, VersionSchema))
  return read.ok ? ok({ version, diffs: read.value.diffs }) : read
}

/** A comment's draft position, with its `line_range` when it covers several lines. */
async function positionOf(
  version: Version,
  entry: GitlabDiffEntry,
  comment: ChangeRequestReviewCommentDraft,
) {
  const range = await lineRangeOf(entry, comment)
  if (range === 'missing') return null
  const other = otherSideLine(entry.diff ?? '', comment.side, comment.line)
  const lines =
    comment.side === 'right'
      ? { new_line: comment.line, ...(other === null ? {} : { old_line: other }) }
      : { old_line: comment.line, ...(other === null ? {} : { new_line: other }) }
  const position: JsonObject = {
    position_type: 'text',
    base_sha: version.base_commit_sha,
    start_sha: version.start_commit_sha,
    head_sha: version.head_commit_sha,
    old_path: entry.old_path,
    new_path: entry.new_path,
    ...lines,
    ...(range === 'none' ? {} : { line_range: range }),
  }
  return position
}

async function publishLineComments(
  api: GitlabApi,
  target: ChangeRequestTarget,
  input: ChangeRequestReviewInput,
  head: string,
) {
  // The agent's tool can send a range whose first line comes after its last.
  const inverted = input.comments.find(
    (comment) => comment.startLine !== undefined && comment.startLine > comment.line,
  )
  if (inverted !== undefined) {
    return gitlabFailure(
      'rejected',
      `The range on ${inverted.path} starts at line ${String(inverted.startLine)}, after its last line ${String(inverted.line)}.`,
    )
  }
  const pinned = await pinnedVersion(api, target, head, input.verdict === 'approve')
  if (!pinned.ok) return pinned
  const drafts: JsonObject[] = []
  for (const comment of input.comments) {
    const entry = pinned.value.diffs.find(
      (diff) => diff.new_path === comment.path || diff.old_path === comment.path,
    )
    if (entry === undefined) {
      return gitlabFailure(
        'rejected',
        `${comment.path} is not among the files this version changes.`,
      )
    }
    const position = await positionOf(pinned.value.version, entry, comment)
    if (position === null) {
      return gitlabFailure(
        'rejected',
        `Lines ${String(comment.startLine)} to ${String(comment.line)} of ${comment.path} are not all among the lines this version shows.`,
      )
    }
    drafts.push({ note: comment.body, position })
  }
  if (input.body.trim() !== '') drafts.push({ note: input.body })
  return postDrafts(api, target, drafts)
}

async function approve(api: GitlabApi, target: ChangeRequestTarget, head: string | undefined) {
  const approved = await restWrite(api, target, {
    method: 'POST',
    path: `${mergeRequestPath(target.repository, target.number)}/approve`,
    ...(head === undefined ? {} : { body: { sha: head } }),
  })
  if (
    approved.ok ||
    approved.code !== 'rejected' ||
    !HTTP_CONFLICT_SENTENCE.test(approved.message)
  ) {
    return approved
  }
  return gitlabFailure(
    'head-moved',
    'New commits arrived since the review was written, so GitLab did not approve it.',
  )
}

const HeadReply = mergeRequestReply(Schema.Struct({ diffHeadSha: Schema.NullOr(Schema.String) }))

/** Before a body goes out with a pinned approval: is the pin still the head? */
async function headIsStill(api: GitlabApi, target: ChangeRequestTarget, head: string) {
  const reply = await api.graphql({
    query: mergeRequestQuery('diffHeadSha'),
    variables: mergeRequestVariables(target),
    schema: HeadReply,
  })
  if (!reply.ok) return reply
  const request = mergeRequestOf(target, reply.value)
  if (!request.ok) return request
  return request.value.diffHeadSha === head ? ok(null) : gitlabFailure('head-moved', APPROVAL_MOVED)
}

/** The line comments as one published review, or the body alone as a comment. */
function writeComments(
  api: GitlabApi,
  target: ChangeRequestTarget,
  input: ChangeRequestReviewInput,
) {
  if (input.comments.length > 0) {
    // The contract pins every review with line comments; a review without a pin cannot place them.
    if (input.expectedHeadCommit === undefined) {
      return Promise.resolve(
        gitlabFailure('invalid-target', 'Line comments need the head they were written on.'),
      )
    }
    return publishLineComments(api, target, input, input.expectedHeadCommit)
  }
  if (input.body.trim() === '') return Promise.resolve(ok(null))
  return postBody(api, target, input)
}

async function postBody(
  api: GitlabApi,
  target: ChangeRequestTarget,
  input: ChangeRequestReviewInput,
) {
  if (input.verdict === 'approve' && input.expectedHeadCommit !== undefined) {
    const still = await headIsStill(api, target, input.expectedHeadCommit)
    if (!still.ok) return still
  }
  return restWrite(api, target, {
    method: 'POST',
    path: `${mergeRequestPath(target.repository, target.number)}/notes`,
    body: { body: input.body },
  })
}

export async function submitReview(
  api: GitlabApi,
  target: ChangeRequestTarget,
  input: ChangeRequestReviewInput,
) {
  if (input.verdict === 'request-changes') {
    return gitlabFailure('unsupported', 'GitLab takes no "request changes" review here.')
  }
  const written = await writeComments(api, target, input)
  if (!written.ok) return written
  if (input.verdict !== 'approve') return ok(null)
  const approved = await approve(api, target, input.expectedHeadCommit)
  return approved.ok ? approved : approvalAfterComments(approved, commentsWritten(input))
}

/** The comments a review writes before its approval: each line comment, and the body. */
function commentsWritten(input: ChangeRequestReviewInput) {
  return input.comments.length + (input.body.trim() === '' ? 0 : 1)
}

/**
 * An approval GitLab refused after the review's comments went out. The failure says they are
 * published, so a retry of the whole review does not post them twice.
 */
function approvalAfterComments(failure: ChangeRequestFailure, written: number) {
  if (written === 0) return failure
  const published = written === 1 ? '1 comment was' : `${written} comments were`
  // A lost answer may still have approved: say so rather than contradict "may have applied".
  const approval = failure.code === 'unknown' ? 'may not be recorded' : 'was not recorded'
  return gitlabFailure(
    failure.code,
    `${failure.message} ${published} published; the approval ${approval}.`,
    {
      ...(failure.attention === undefined ? {} : { attention: failure.attention }),
      ...(failure.retryAt === undefined ? {} : { retryAt: failure.retryAt }),
    },
  )
}
