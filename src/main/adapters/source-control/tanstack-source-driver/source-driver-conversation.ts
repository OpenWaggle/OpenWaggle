import { Schema } from '@shared/schema'
import type {
  ChangeRequestCommentUpdate,
  ChangeRequestReviewCommentDraft,
  ChangeRequestReviewInput,
  ChangeRequestThreadReply,
  ChangeRequestThreadResolution,
} from '@shared/types/change-request-conversation'
import type {
  ChangeRequestFailure,
  ChangeRequestTarget,
  ChangeRequestUpdateInput,
} from '@shared/types/change-request-driver'
import type { ChangeRequestReviewVerdict } from '@shared/types/change-request-hosted'
import { driverFailure } from '../github-driver/github-driver-failure'
import { ok, repoPath, type SourceSession } from './source-driver-context'
import { pullPath, readPull } from './source-driver-reads'

/*
 * Comments, thread replies and resolutions, reviews and edits. A write's answer is not read
 * past its status: Source applied it once it answered 2xx. A review with line comments is pinned
 * to the head its comments were written on: each carries that commit, and the head is checked
 * first, so a review never lands on lines that moved.
 */

/** Characters of a commit id a sentence shows. */
const SHORT_SHA = 7
const NUMERIC_ID = /^[1-9]\d{0,15}$/u

const VERDICTS: Readonly<Record<ChangeRequestReviewVerdict, string>> = {
  comment: 'commented',
  approve: 'approved',
  'request-changes': 'changes_requested',
}

/** A write's answer: only its status is read. */
const Ack = Schema.Unknown

function invalidId(what: string, id: string) {
  return NUMERIC_ID.test(id)
    ? null
    : driverFailure('not-found', `${JSON.stringify(id)} is not a TanStack Source ${what} id.`)
}

export async function addComment(
  session: SourceSession,
  target: ChangeRequestTarget,
  body: string,
) {
  const sent = await session.json({
    method: 'POST',
    path: `${repoPath(target.repository)}/issues/${target.number}/comments`,
    body: { body },
    schema: Ack,
  })
  return sent.ok ? ok(null) : sent
}

/** A comment, a review's text or a line comment: Source edits them all by id. */
export async function updateComment(
  session: SourceSession,
  target: ChangeRequestTarget,
  input: ChangeRequestCommentUpdate,
) {
  const invalid = invalidId('comment', input.commentId)
  if (invalid !== null) return invalid
  const sent = await session.json({
    method: 'PATCH',
    path: `${repoPath(target.repository)}/issues/comments/${input.commentId}`,
    body: { body: input.body },
    schema: Ack,
  })
  return sent.ok ? ok(null) : sent
}

export async function replyToThread(
  session: SourceSession,
  target: ChangeRequestTarget,
  input: ChangeRequestThreadReply,
) {
  const invalid = invalidId('thread', input.threadId)
  if (invalid !== null) return invalid
  const sent = await session.json({
    method: 'POST',
    path: `${pullPath(target)}/comments`,
    body: { replyTo: Number(input.threadId), body: input.body },
    schema: Ack,
  })
  return sent.ok ? ok(null) : sent
}

export async function setThreadResolved(
  session: SourceSession,
  target: ChangeRequestTarget,
  input: ChangeRequestThreadResolution,
) {
  const invalid = invalidId('thread', input.threadId)
  if (invalid !== null) return invalid
  const sent = await session.json({
    method: 'PUT',
    path: `${pullPath(target)}/threads/${input.threadId}`,
    body: { resolved: input.resolved },
    schema: Ack,
  })
  return sent.ok ? ok(null) : sent
}

export function headMoved(expected: string, current: string | null) {
  return driverFailure(
    'head-moved',
    `The pull request's head moved from ${expected.slice(0, SHORT_SHA)} to ${current?.slice(0, SHORT_SHA) ?? 'an unknown commit'} since it was read. Review the new commits and try again.`,
  )
}

function lineComment(comment: ChangeRequestReviewCommentDraft, commit: string) {
  return {
    path: comment.path,
    side: comment.side === 'left' ? 'old' : 'new',
    line: comment.line,
    ...(comment.startLine === undefined ? {} : { startLine: comment.startLine }),
    commitId: commit,
    body: comment.body,
  }
}

/**
 * Source refuses a line comment (422) when its commit is no longer the head, or when its lines
 * are not in the diff. A refused review with line comments reads the head again to tell the two
 * apart.
 */
async function refusedReview(
  session: SourceSession,
  target: ChangeRequestTarget,
  expected: string,
  failure: ChangeRequestFailure,
) {
  if (failure.code !== 'rejected') return failure
  const pull = await readPull(session, target)
  if (!pull.ok || pull.value.headSha === expected) return failure
  return headMoved(expected, pull.value.headSha)
}

export async function submitReview(
  session: SourceSession,
  target: ChangeRequestTarget,
  input: ChangeRequestReviewInput,
) {
  const expected = input.expectedHeadCommit
  if (expected !== undefined) {
    const pull = await readPull(session, target)
    if (!pull.ok) return pull
    if (pull.value.headSha !== expected) return headMoved(expected, pull.value.headSha)
  }
  const comments =
    expected === undefined ? [] : input.comments.map((entry) => lineComment(entry, expected))
  const sent = await session.json({
    method: 'POST',
    path: `${pullPath(target)}/reviews`,
    body: {
      verdict: VERDICTS[input.verdict],
      ...(input.body === '' ? {} : { body: input.body }),
      ...(comments.length === 0 ? {} : { comments }),
    },
    schema: Ack,
  })
  if (sent.ok) return ok(null)
  return expected === undefined || comments.length === 0
    ? sent
    : refusedReview(session, target, expected, sent)
}

/**
 * The title and description. Source documents no route that moves a pull request's base, so the
 * driver leaves `editBase` off, and this refusal guards a caller that sends a base anyway.
 */
export async function updatePullRequest(
  session: SourceSession,
  target: ChangeRequestTarget,
  input: ChangeRequestUpdateInput,
) {
  if (input.baseRef !== undefined) {
    return driverFailure(
      'unsupported',
      'TanStack Source has no documented way to change a pull request’s base branch from OpenWaggle. Change it on TanStack Source.',
    )
  }
  const sent = await session.json({
    method: 'PATCH',
    path: pullPath(target),
    body: {
      ...(input.title === undefined ? {} : { title: input.title }),
      ...(input.body === undefined ? {} : { body: input.body }),
    },
    schema: Ack,
  })
  return sent.ok ? ok(null) : sent
}
