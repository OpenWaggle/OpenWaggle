import { Schema, type SchemaType } from '@shared/schema'
import type {
  IssueDetail,
  IssueRepositoryTarget,
  IssueState,
  IssueStateReason,
  IssueSummary,
  IssueTarget,
} from '@shared/types/issue-tracker'
import type {
  IssueAssigneesInput,
  IssueCommentUpdateInput,
  IssueCreateInput,
  IssueLabelsInput,
  IssueSetStateInput,
  IssueUpdateInput,
} from '../../../ports/issue-tracker-driver'
import { type GithubSession, ok, repoPath } from './github-driver-context'
import {
  githubRepoOf,
  readGithubIssueAssigneeCandidates,
  readGithubIssueLabelCandidates,
  readGithubIssueTemplates,
  RestLabelSchema,
  RestUserSchema,
  setGithubIssueReaction,
} from './github-issue-driver-meta'

export {
  readGithubIssueAssigneeCandidates,
  readGithubIssueLabelCandidates,
  readGithubIssueTemplates,
  setGithubIssueReaction,
}

const RestIssueSchema = Schema.Struct({
  number: Schema.Number,
  html_url: Schema.String,
  title: Schema.String,
  body: Schema.optionalKey(Schema.NullOr(Schema.String)),
  state: Schema.String,
  state_reason: Schema.optionalKey(Schema.NullOr(Schema.String)),
  user: Schema.optionalKey(RestUserSchema),
  assignees: Schema.optionalKey(Schema.Array(RestUserSchema)),
  labels: Schema.optionalKey(Schema.Array(Schema.Union([RestLabelSchema, Schema.String]))),
  comments: Schema.optionalKey(Schema.Number),
  locked: Schema.optionalKey(Schema.Boolean),
  created_at: Schema.String,
  updated_at: Schema.String,
  closed_at: Schema.optionalKey(Schema.NullOr(Schema.String)),
})

const CommentMutationReply = Schema.Struct({
  updateIssueComment: Schema.NullOr(
    Schema.Struct({ issueComment: Schema.NullOr(Schema.Struct({ id: Schema.String })) }),
  ),
})

function mapRestStateReason(raw: string | null | undefined) {
  if (raw === 'completed') return 'completed' as const
  if (raw === 'not_planned') return 'not-planned' as const
  if (raw === 'reopened') return 'reopened' as const
  const none: IssueStateReason = null
  return none
}

function mapRestIssueSummary(
  target: IssueRepositoryTarget,
  raw: SchemaType<typeof RestIssueSchema>,
) {
  const author =
    raw.user === null || raw.user === undefined
      ? null
      : {
          login: raw.user.login,
          name: raw.user.name ?? null,
          avatarUrl: raw.user.avatar_url ?? null,
        }
  const assignees = (raw.assignees ?? []).flatMap((entry) =>
    entry === null
      ? []
      : [{ login: entry.login, name: entry.name ?? null, avatarUrl: entry.avatar_url ?? null }],
  )
  const labels = (raw.labels ?? []).map((entry) =>
    typeof entry === 'string'
      ? { name: entry, color: null, description: null }
      : { name: entry.name, color: entry.color ?? null, description: entry.description ?? null },
  )
  const state: IssueState = raw.state.toLowerCase() === 'closed' ? 'closed' : 'open'
  const summary: IssueSummary = {
    tracker: 'github',
    host: target.host,
    repository: `${target.owner}/${target.repository}`,
    number: raw.number,
    url: raw.html_url,
    title: raw.title,
    state,
    stateReason: mapRestStateReason(raw.state_reason),
    author,
    assignees,
    labels,
    commentCount: raw.comments ?? 0,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
    closedAt: raw.closed_at ?? null,
  }
  return summary
}

function mapRestIssueDetail(
  target: IssueRepositoryTarget,
  raw: SchemaType<typeof RestIssueSchema>,
) {
  const detail: IssueDetail = {
    ...mapRestIssueSummary(target, raw),
    body: raw.body ?? '',
    reactions: [],
    locked: raw.locked === true,
  }
  return detail
}

export async function createGithubIssue(
  session: GithubSession,
  target: IssueRepositoryTarget,
  input: IssueCreateInput,
) {
  const reply = await session.rest({
    method: 'POST',
    path: `${repoPath(githubRepoOf(target))}/issues`,
    body: {
      title: input.title,
      ...(input.body === undefined ? {} : { body: input.body }),
      ...(input.labels === undefined ? {} : { labels: [...input.labels] }),
      ...(input.assignees === undefined ? {} : { assignees: [...input.assignees] }),
    },
    schema: RestIssueSchema,
  })
  if (!reply.ok) return reply
  return ok(mapRestIssueSummary(target, reply.value.data))
}

export async function updateGithubIssue(
  session: GithubSession,
  target: IssueTarget,
  input: IssueUpdateInput,
) {
  const reply = await session.rest({
    method: 'PATCH',
    path: `${repoPath(githubRepoOf(target))}/issues/${target.number}`,
    body: {
      ...(input.title === undefined ? {} : { title: input.title }),
      ...(input.body === undefined ? {} : { body: input.body }),
    },
    schema: RestIssueSchema,
  })
  if (!reply.ok) return reply
  return ok(mapRestIssueDetail(target, reply.value.data))
}

export async function setGithubIssueState(
  session: GithubSession,
  target: IssueTarget,
  input: IssueSetStateInput,
) {
  const restReason = input.stateReason === 'not-planned' ? 'not_planned' : input.stateReason
  const reply = await session.rest({
    method: 'PATCH',
    path: `${repoPath(githubRepoOf(target))}/issues/${target.number}`,
    body: {
      state: input.state,
      ...(restReason === undefined ? {} : { state_reason: restReason }),
    },
    schema: RestIssueSchema,
  })
  if (!reply.ok) return reply
  return ok(mapRestIssueDetail(target, reply.value.data))
}

export async function commentGithubIssue(
  session: GithubSession,
  target: IssueTarget,
  body: string,
) {
  const reply = await session.rest({
    method: 'POST',
    path: `${repoPath(githubRepoOf(target))}/issues/${target.number}/comments`,
    body: { body },
    schema: Schema.Unknown,
  })
  return reply.ok ? ok(null) : reply
}

export async function updateGithubIssueComment(
  session: GithubSession,
  target: IssueTarget,
  input: IssueCommentUpdateInput,
) {
  if (/^\d+$/u.test(input.commentId)) {
    const reply = await session.rest({
      method: 'PATCH',
      path: `${repoPath(githubRepoOf(target))}/issues/comments/${input.commentId}`,
      body: { body: input.body },
      schema: Schema.Unknown,
    })
    return reply.ok ? ok(null) : reply
  }
  const reply = await session.mutate({
    name: 'UpdateIssueComment',
    query: `mutation UpdateIssueComment($id: ID!, $body: String!) {
      updateIssueComment(input: { id: $id, body: $body }) { issueComment { id } }
    }`,
    variables: { id: input.commentId, body: input.body },
    schema: CommentMutationReply,
  })
  return reply.ok ? ok(null) : reply
}

export async function setGithubIssueLabels(
  session: GithubSession,
  target: IssueTarget,
  input: IssueLabelsInput,
) {
  if (input.labels.length === 0) return ok(null)
  const base = `${repoPath(githubRepoOf(target))}/issues/${target.number}/labels`
  if (input.applied) {
    const reply = await session.rest({
      method: 'POST',
      path: base,
      body: { labels: [...input.labels] },
      schema: Schema.Unknown,
    })
    return reply.ok ? ok(null) : reply
  }
  for (const label of input.labels) {
    const reply = await session.rest({
      method: 'DELETE',
      path: `${base}/${encodeURIComponent(label)}`,
      schema: Schema.Unknown,
    })
    if (!reply.ok && reply.code !== 'not-found') return reply
  }
  return ok(null)
}

export async function setGithubIssueAssignees(
  session: GithubSession,
  target: IssueTarget,
  input: IssueAssigneesInput,
) {
  if (input.assignees.length === 0) return ok(null)
  const reply = await session.rest({
    method: input.assigned ? 'POST' : 'DELETE',
    path: `${repoPath(githubRepoOf(target))}/issues/${target.number}/assignees`,
    body: { assignees: [...input.assignees] },
    schema: Schema.Unknown,
  })
  return reply.ok ? ok(null) : reply
}
