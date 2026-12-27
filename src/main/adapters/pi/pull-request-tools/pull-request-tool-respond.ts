import { match } from '@openwaggle/ts-match'
import type {
  ChangeRequestReviewCommentDraft,
  ChangeRequestReviewInput,
} from '@shared/types/change-request-conversation'
import type {
  ChangeRequestCapabilities,
  ChangeRequestTarget,
} from '@shared/types/change-request-driver'
import type { ChangeRequestService } from '../../../services/source-control/change-request-service'
import {
  approvalLabel,
  authorizePullRequestWrite,
  requestWrite,
} from './pull-request-tool-authorize'
import { unsupportedWrite } from './pull-request-tool-capabilities'
import type { PullRequestToolEnv } from './pull-request-tool-context'
import { invalidHeadPin, pinnedHead, withReadAgain } from './pull-request-tool-head'
import { answered, failed } from './pull-request-tool-result'
import { resolvePullRequest } from './pull-request-tool-target'
import type {
  PullRequestRespondParameters,
  PullRequestReviewParameters,
} from './pull-request-tools-parameters'

/*
 * `pull_request_respond` and `pull_request_review`: the agent's side of a request's conversation.
 * Comments, replies and thread resolution share one grant per request; an approval and a request
 * for changes each have their own.
 */

type RespondAction = PullRequestRespondParameters['action']

/** What each answer needs of the driver, and how the user is asked about it. */
const RESPONSES = {
  comment: { offered: 'comment', operation: 'comment', what: 'comment on' },
  reply: {
    offered: 'threadReplies',
    operation: 'reply to review threads',
    what: 'reply in a review thread of',
  },
  resolve: {
    offered: 'resolveThreads',
    operation: 'resolve review threads',
    what: 'resolve a review thread of',
  },
  unresolve: {
    offered: 'resolveThreads',
    operation: 'resolve review threads',
    what: 'unresolve a review thread of',
  },
} as const satisfies Record<
  RespondAction,
  { offered: keyof ChangeRequestCapabilities; operation: string; what: string }
>

/** Why the arguments cannot make this answer, or null. */
function missingArgument(params: PullRequestRespondParameters) {
  const { action, body, threadId } = params
  if ((action === 'comment' || action === 'reply') && (body === undefined || body.trim() === '')) {
    return failed('invalid-target', `${action} needs a body.`)
  }
  if (action !== 'comment' && threadId === undefined) {
    return failed('invalid-target', `${action} needs threadId, from threads in pull_request_read.`)
  }
  return null
}

/** A success's notice, such as a comment the host holds for a maintainer to review. */
function noticeOf(outcome: { readonly notice?: string }) {
  return outcome.notice === undefined ? {} : { notice: outcome.notice }
}

function respond(
  service: ChangeRequestService,
  target: ChangeRequestTarget,
  params: PullRequestRespondParameters,
) {
  const body = params.body ?? ''
  const threadId = params.threadId ?? ''
  return match(params.action)
    .with('comment', () => service.comment(target, body))
    .with('reply', () => service.replyToThread(target, { threadId, body }))
    .with('resolve', 'unresolve', (action) =>
      service.setThreadResolved(target, { threadId, resolved: action === 'resolve' }),
    )
    .exhaustive()
}

/** `pull_request_respond`: a comment, a reply in a thread, or resolving one. */
export async function respondOnPullRequest(
  env: PullRequestToolEnv,
  params: PullRequestRespondParameters,
) {
  const invalid = missingArgument(params)
  if (invalid) return invalid
  const request = await resolvePullRequest(env, params)
  if (!request.ok) return request
  const { target, label } = request.value
  const response = RESPONSES[params.action]
  const missing = await unsupportedWrite(
    env,
    target.repository,
    (capabilities) => capabilities[response.offered],
    response.operation,
  )
  if (missing) return missing
  const refused = await authorizePullRequestWrite(
    env.call,
    requestWrite(
      request.value,
      'comment',
      `${response.what} ${approvalLabel(request.value)}`,
      params.body,
    ),
  )
  if (refused) return refused
  const outcome = await env.service((service) => respond(service, target, params))
  if (!outcome.ok) return outcome
  return answered({
    request: label,
    provider: target.repository.provider,
    done: params.action,
    ...noticeOf(outcome),
  })
}

function draftsOf(comments: PullRequestReviewParameters['comments']) {
  return (comments ?? []).map((comment) => {
    const draft: ChangeRequestReviewCommentDraft = {
      path: comment.path,
      line: comment.line,
      side: comment.side ?? 'right',
      ...(comment.startLine === undefined ? {} : { startLine: comment.startLine }),
      body: comment.body,
    }
    return draft
  })
}

const REVIEW_VERBS = {
  approve: 'approve',
  'request-changes': 'request changes on',
  comment: 'review',
}

/** What the person reads of a review: its body, then each line comment with path and line. */
function reviewContent(params: PullRequestReviewParameters) {
  const lines = (params.comments ?? []).map((comment) => {
    const range = comment.startLine === undefined ? '' : `${String(comment.startLine)}-`
    return `${comment.path}:${range}${String(comment.line)}: ${comment.body}`
  })
  const parts = [params.body ?? '', ...lines].filter((part) => part.trim() !== '')
  return parts.length === 0 ? undefined : parts.join('\n\n')
}

/** The review to submit: line comments go with the full head commit they were written on. */
function reviewInput(params: PullRequestReviewParameters, headCommit: string | undefined) {
  const [first, ...rest] = draftsOf(params.comments)
  const { verdict } = params
  const body = params.body ?? ''
  const input: ChangeRequestReviewInput =
    first === undefined || headCommit === undefined
      ? {
          verdict,
          body,
          comments: [],
          ...(headCommit === undefined ? {} : { expectedHeadCommit: headCommit }),
        }
      : { verdict, body, comments: [first, ...rest], expectedHeadCommit: headCommit }
  return input
}

/** Why the review's head pin cannot stand, asked before anything is read; or null. */
function invalidReviewPin(lineComments: number, expected: string | undefined) {
  if (expected !== undefined) return invalidHeadPin(expected)
  if (lineComments === 0) return null
  return failed(
    'invalid-target',
    'Line comments need expectedHeadCommit: the summary.headCommit of the diff they were written on.',
  )
}

/** What each review verdict does, for the refusal of a host that cannot. */
const REVIEW_OPERATIONS = {
  approve: 'approve in a review',
  'request-changes': 'request changes in a review',
  comment: 'submit a review that only comments',
} as const

/** `pull_request_review`: a verdict, with line comments pinned to the head they were written on. */
export async function reviewPullRequest(
  env: PullRequestToolEnv,
  params: PullRequestReviewParameters,
) {
  const lineComments = params.comments?.length ?? 0
  const expected = params.expectedHeadCommit
  const invalid = invalidReviewPin(lineComments, expected)
  if (invalid) return invalid
  const request = await resolvePullRequest(env, params)
  if (!request.ok) return request
  const { target, label } = request.value
  const { verdict } = params
  const missing = await unsupportedWrite(
    env,
    target.repository,
    (capabilities) =>
      capabilities.reviewVerdicts.includes(verdict) &&
      (lineComments === 0 || capabilities.lineComments),
    lineComments === 0 ? REVIEW_OPERATIONS[verdict] : 'submit line comments with a review',
  )
  if (missing) return missing
  const pinned = expected === undefined ? null : await pinnedHead(env, target, expected)
  if (pinned !== null && !pinned.ok) return pinned
  const lines = lineComments === 0 ? '' : ` with ${String(lineComments)} line comments`
  const refused = await authorizePullRequestWrite(
    env.call,
    requestWrite(
      request.value,
      verdict,
      `${REVIEW_VERBS[verdict]} ${approvalLabel(request.value)}${lines}`,
      reviewContent(params),
    ),
  )
  if (refused) return refused
  const input = reviewInput(params, pinned?.value.headCommit)
  const outcome = await env.service((service) => service.submitReview(target, input))
  if (!outcome.ok) return withReadAgain(outcome)
  return answered({
    request: label,
    provider: target.repository.provider,
    reviewed: verdict,
    lineComments,
    ...noticeOf(outcome),
  })
}
