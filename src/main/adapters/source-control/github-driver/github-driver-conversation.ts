import { Schema } from '@shared/schema'
import type {
  ChangeRequestCommentKind,
  ChangeRequestCommentUpdate,
  ChangeRequestReactionInput,
  ChangeRequestReviewCommentDraft,
  ChangeRequestReviewInput,
  ChangeRequestThreadReply,
  ChangeRequestThreadResolution,
} from '@shared/types/change-request-conversation'
import type {
  ChangeRequestOutcome,
  ChangeRequestTarget,
  ChangeRequestUpdateInput,
} from '@shared/types/change-request-driver'
import type { ChangeRequestReviewVerdict } from '@shared/types/change-request-hosted'
import type { GithubJsonValue } from '../github-api/github-api-graphql'
import { GITHUB_REACTION_CONTENT } from './github-driver-activity-map'
import type { GithubSession } from './github-driver-context'
import { driverFailure } from '../change-request-driver-support'
import { mutatePullRequest, readPullRequestId, runMutation } from './github-driver-mutation'

/*
 * Writes to a pull request's text and conversation, all GraphQL mutations. A write that names a
 * comment or thread by its node id first checks that the node belongs to the target request, so
 * an id from elsewhere never changes another request the token can reach.
 */

const ACK = '{ clientMutationId }'

const NODE_PULL_REQUEST = 'number repository { nameWithOwner }'

const NodePullRequestSchema = Schema.Struct({
  number: Schema.Number,
  repository: Schema.Struct({ nameWithOwner: Schema.String }),
})

const NodeReply = Schema.Struct({
  node: Schema.NullOr(
    Schema.Struct({
      __typename: Schema.String,
      pullRequest: Schema.optionalKey(NodePullRequestSchema),
      // An issue comment's pull request is nullable, so it gets its own response name.
      issuePullRequest: Schema.optionalKey(Schema.NullOr(NodePullRequestSchema)),
    }),
  ),
})

const NODE_QUERY = `query NodePullRequest($id: ID!) {
  node(id: $id) {
    __typename
    ... on PullRequestReviewThread { pullRequest { ${NODE_PULL_REQUEST} } }
    ... on PullRequestReview { pullRequest { ${NODE_PULL_REQUEST} } }
    ... on PullRequestReviewComment { pullRequest { ${NODE_PULL_REQUEST} } }
    ... on IssueComment { issuePullRequest: pullRequest { ${NODE_PULL_REQUEST} } }
  }
}`

/**
 * Null when node `id` is one of `types` and belongs to the target request; otherwise the failure
 * that refuses the write before it is sent.
 */
async function checkNodeOnTarget(
  session: GithubSession,
  target: ChangeRequestTarget,
  input: { readonly id: string; readonly types: readonly string[]; readonly what: string },
) {
  const reply = await session.query({
    name: 'NodePullRequest',
    query: NODE_QUERY,
    variables: { id: input.id },
    schema: NodeReply,
  })
  if (!reply.ok) return reply
  const { repository, number } = target
  const request = `pull request #${number} in ${repository.owner}/${repository.repository}`
  const node = reply.value.node
  if (node === null || !input.types.includes(node.__typename)) {
    return driverFailure('not-found', `The ${request} has no ${input.what} ${input.id}.`)
  }
  const owner = node.pullRequest ?? node.issuePullRequest ?? null
  const name = `${repository.owner}/${repository.repository}`.toLowerCase()
  if (
    owner === null ||
    owner.number !== number ||
    owner.repository.nameWithOwner.toLowerCase() !== name
  ) {
    return driverFailure(
      'invalid-target',
      `The ${input.what} ${input.id} does not belong to the ${request}, so OpenWaggle did not change it.`,
    )
  }
  return null
}

/** Runs `write` once node `id` is checked to belong to the target request. */
async function onTargetNode(
  session: GithubSession,
  target: ChangeRequestTarget,
  node: { readonly id: string; readonly types: readonly string[]; readonly what: string },
  write: () => Promise<ChangeRequestOutcome<null>>,
) {
  const refused = await checkNodeOnTarget(session, target, node)
  return refused ?? write()
}

export function updatePullRequest(
  session: GithubSession,
  target: ChangeRequestTarget,
  input: ChangeRequestUpdateInput,
) {
  const fields: [string, string, string | undefined][] = [
    ['title', 'title', input.title],
    ['body', 'body', input.body],
    ['baseRefName', 'base', input.baseRef],
  ]
  const present = fields.flatMap(([field, variable, value]) =>
    value === undefined ? [] : [{ field, variable, value }],
  )
  const variables: Record<string, string> = {}
  for (const entry of present) variables[entry.variable] = entry.value
  return mutatePullRequest(session, target, {
    name: 'UpdatePullRequest',
    field: 'updatePullRequest',
    mutation: `mutation UpdatePullRequest($id: ID!${present.map((entry) => `, $${entry.variable}: String!`).join('')}) {
      updatePullRequest(input: { pullRequestId: $id${present.map((entry) => `, ${entry.field}: $${entry.variable}`).join('')} }) ${ACK}
    }`,
    variables,
  })
}

export function addComment(session: GithubSession, target: ChangeRequestTarget, body: string) {
  return mutatePullRequest(session, target, {
    name: 'AddComment',
    field: 'addComment',
    mutation: `mutation AddComment($id: ID!, $body: String!) {
      addComment(input: { subjectId: $id, body: $body }) ${ACK}
    }`,
    variables: { body },
  })
}

const COMMENT_UPDATES: Readonly<
  Record<
    ChangeRequestCommentKind,
    { readonly field: string; readonly idField: string; readonly type: string }
  >
> = {
  comment: { field: 'updateIssueComment', idField: 'id', type: 'IssueComment' },
  review: {
    field: 'updatePullRequestReview',
    idField: 'pullRequestReviewId',
    type: 'PullRequestReview',
  },
  'review-comment': {
    field: 'updatePullRequestReviewComment',
    idField: 'pullRequestReviewCommentId',
    type: 'PullRequestReviewComment',
  },
}

const THREAD = { types: ['PullRequestReviewThread'], what: 'review thread' } as const
const COMMENT_TYPES = ['IssueComment', 'PullRequestReview', 'PullRequestReviewComment'] as const

export function updateComment(
  session: GithubSession,
  target: ChangeRequestTarget,
  input: ChangeRequestCommentUpdate,
) {
  const { field, idField, type } = COMMENT_UPDATES[input.kind]
  const node = { id: input.commentId, types: [type], what: 'comment' }
  return onTargetNode(session, target, node, () =>
    runMutation(session, {
      name: 'UpdateComment',
      field,
      mutation: `mutation UpdateComment($id: ID!, $body: String!) {
        ${field}(input: { ${idField}: $id, body: $body }) ${ACK}
      }`,
      variables: { id: input.commentId, body: input.body },
    }),
  )
}

export function replyToThread(
  session: GithubSession,
  target: ChangeRequestTarget,
  input: ChangeRequestThreadReply,
) {
  return onTargetNode(session, target, { ...THREAD, id: input.threadId }, () =>
    runMutation(session, {
      name: 'ReplyToThread',
      field: 'addPullRequestReviewThreadReply',
      mutation: `mutation ReplyToThread($thread: ID!, $body: String!) {
        addPullRequestReviewThreadReply(input: { pullRequestReviewThreadId: $thread, body: $body }) ${ACK}
      }`,
      variables: { thread: input.threadId, body: input.body },
    }),
  )
}

export function setThreadResolved(
  session: GithubSession,
  target: ChangeRequestTarget,
  input: ChangeRequestThreadResolution,
) {
  const field = input.resolved ? 'resolveReviewThread' : 'unresolveReviewThread'
  return onTargetNode(session, target, { ...THREAD, id: input.threadId }, () =>
    runMutation(session, {
      name: 'SetThreadResolved',
      field,
      mutation: `mutation SetThreadResolved($thread: ID!) { ${field}(input: { threadId: $thread }) ${ACK} }`,
      variables: { thread: input.threadId },
    }),
  )
}

export async function setReaction(
  session: GithubSession,
  target: ChangeRequestTarget,
  input: ChangeRequestReactionInput,
) {
  let subject = input.subjectId
  if (subject === undefined) {
    const pullRequest = await readPullRequestId(session, target)
    if (!pullRequest.ok) return pullRequest
    subject = pullRequest.value.id
  } else {
    const node = { id: subject, types: COMMENT_TYPES, what: 'comment' }
    const refused = await checkNodeOnTarget(session, target, node)
    if (refused !== null) return refused
  }
  const field = input.reacted ? 'addReaction' : 'removeReaction'
  return runMutation(session, {
    name: 'SetReaction',
    field,
    mutation: `mutation SetReaction($subject: ID!, $content: ReactionContent!) {
      ${field}(input: { subjectId: $subject, content: $content }) ${ACK}
    }`,
    variables: { subject, content: GITHUB_REACTION_CONTENT[input.content] },
  })
}

const REVIEW_EVENTS: Readonly<Record<ChangeRequestReviewVerdict, string>> = {
  comment: 'COMMENT',
  approve: 'APPROVE',
  'request-changes': 'REQUEST_CHANGES',
}

function reviewThreads(comments: readonly ChangeRequestReviewCommentDraft[]) {
  return comments.map((comment) => {
    const side = comment.side === 'left' ? 'LEFT' : 'RIGHT'
    // A range is one-sided by contract (change-request-write.ts): it starts on the side it ends.
    const range: Record<string, GithubJsonValue> =
      comment.startLine === undefined || comment.startLine === comment.line
        ? {}
        : { startLine: comment.startLine, startSide: side }
    const thread: Record<string, GithubJsonValue> = {
      path: comment.path,
      line: comment.line,
      side,
      body: comment.body,
      ...range,
    }
    return thread
  })
}

/**
 * Submits a review with its line comments in one mutation. A review pinned to a head that has
 * moved is refused, since its line numbers belong to the old diff, and one with line comments
 * must be pinned.
 */
export async function submitReview(
  session: GithubSession,
  target: ChangeRequestTarget,
  input: ChangeRequestReviewInput,
) {
  const comments: readonly ChangeRequestReviewCommentDraft[] = input.comments
  const expected = input.expectedHeadCommit
  if (comments.length > 0 && expected === undefined) {
    return driverFailure(
      'invalid-target',
      'A review with line comments needs the head commit they were written on.',
    )
  }
  const pullRequest = await readPullRequestId(session, target)
  if (!pullRequest.ok) return pullRequest
  const { id, headRefOid } = pullRequest.value
  if (expected !== undefined && expected !== headRefOid) {
    return driverFailure(
      'head-moved',
      'New commits were pushed since the review was started. Review the new diff and submit again.',
    )
  }
  return runMutation(session, {
    name: 'SubmitReview',
    field: 'addPullRequestReview',
    mutation: `mutation SubmitReview(
      $id: ID!, $event: PullRequestReviewEvent!, $body: String, $threads: [DraftPullRequestReviewThread!]
      ${expected === undefined ? '' : ', $commit: GitObjectID!'}
    ) {
      addPullRequestReview(input: {
        pullRequestId: $id, event: $event, body: $body, threads: $threads
        ${expected === undefined ? '' : ', commitOID: $commit'}
      }) ${ACK}
    }`,
    variables: {
      id,
      event: REVIEW_EVENTS[input.verdict],
      body: input.body,
      threads: reviewThreads(comments),
      ...(expected === undefined ? {} : { commit: expected }),
    },
  })
}
