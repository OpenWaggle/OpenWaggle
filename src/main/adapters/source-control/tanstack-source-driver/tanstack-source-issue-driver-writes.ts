import { Schema } from '@shared/schema'
import type { IssueRepositoryTarget, IssueTarget } from '@shared/types/issue-tracker'
import type {
  IssueAssigneesInput,
  IssueCommentUpdateInput,
  IssueCreateInput,
  IssueLabelsInput,
  IssueSetStateInput,
  IssueUpdateInput,
} from '../../../ports/issue-tracker-driver'
import { ok, repoPath, type SourceSession } from './source-driver-context'
import { isHeld } from './source-driver-schemas'
import {
  mapSourceIssueDetail,
  mapSourceIssueSummary,
  SourceIssueSchema,
} from './tanstack-source-issue-driver-reads'

const WriteModerationSchema = Schema.Struct({
  moderation: Schema.optionalKey(Schema.NullOr(Schema.String)),
  notice: Schema.optionalKey(Schema.NullOr(Schema.String)),
})

const HELD_WRITE_NOTICE =
  'TanStack Source held this item for moderation before showing it publicly.'

function sourceRepoOf(target: IssueRepositoryTarget) {
  return {
    provider: 'tanstack-source' as const,
    host: target.host,
    owner: target.owner,
    repository: target.repository,
  }
}

export async function createSourceIssue(
  session: SourceSession,
  target: IssueRepositoryTarget,
  input: IssueCreateInput,
) {
  const reply = await session.json({
    method: 'POST',
    path: `${repoPath(sourceRepoOf(target))}/issues`,
    body: {
      title: input.title,
      ...(input.body === undefined ? {} : { body: input.body }),
      ...(input.labels === undefined ? {} : { labels: [...input.labels] }),
      ...(input.assignees === undefined ? {} : { assignees: [...input.assignees] }),
    },
    schema: SourceIssueSchema,
  })
  if (!reply.ok) return reply
  const summary = mapSourceIssueSummary(
    session.host,
    `${target.owner}/${target.repository}`,
    reply.value,
  )
  return isHeld(reply.value)
    ? { ok: true as const, value: summary, notice: HELD_WRITE_NOTICE }
    : ok(summary)
}

export async function updateSourceIssue(
  session: SourceSession,
  target: IssueTarget,
  input: IssueUpdateInput,
) {
  const reply = await session.json({
    method: 'PATCH',
    path: `${repoPath(sourceRepoOf(target))}/issues/${target.number}`,
    body: {
      ...(input.title === undefined ? {} : { title: input.title }),
      ...(input.body === undefined ? {} : { body: input.body }),
    },
    schema: SourceIssueSchema,
  })
  if (!reply.ok) return reply
  const detail = mapSourceIssueDetail(
    session.host,
    `${target.owner}/${target.repository}`,
    reply.value,
  )
  return isHeld(reply.value)
    ? { ok: true as const, value: detail, notice: HELD_WRITE_NOTICE }
    : ok(detail)
}

export async function setSourceIssueState(
  session: SourceSession,
  target: IssueTarget,
  input: IssueSetStateInput,
) {
  const reply = await session.json({
    method: 'PATCH',
    path: `${repoPath(sourceRepoOf(target))}/issues/${target.number}`,
    body: { state: input.state },
    schema: SourceIssueSchema,
  })
  if (!reply.ok) return reply
  const detail = mapSourceIssueDetail(
    session.host,
    `${target.owner}/${target.repository}`,
    reply.value,
  )
  return isHeld(reply.value)
    ? { ok: true as const, value: detail, notice: HELD_WRITE_NOTICE }
    : ok(detail)
}

export async function commentSourceIssue(
  session: SourceSession,
  target: IssueTarget,
  body: string,
) {
  const reply = await session.json({
    method: 'POST',
    path: `${repoPath(sourceRepoOf(target))}/issues/${target.number}/comments`,
    body: { body },
    schema: WriteModerationSchema,
  })
  if (!reply.ok) return reply
  if (isHeld(reply.value)) {
    return { ok: true as const, value: null, notice: reply.value.notice ?? HELD_WRITE_NOTICE }
  }
  return ok(null)
}

export async function updateSourceIssueComment(
  session: SourceSession,
  target: IssueTarget,
  input: IssueCommentUpdateInput,
) {
  const reply = await session.json({
    method: 'PATCH',
    path: `${repoPath(sourceRepoOf(target))}/issues/comments/${encodeURIComponent(input.commentId)}`,
    body: { body: input.body },
    schema: WriteModerationSchema,
  })
  if (!reply.ok) return reply
  if (isHeld(reply.value)) {
    return { ok: true as const, value: null, notice: reply.value.notice ?? HELD_WRITE_NOTICE }
  }
  return ok(null)
}

export async function setSourceIssueLabels(
  session: SourceSession,
  target: IssueTarget,
  input: IssueLabelsInput,
) {
  if (input.labels.length === 0) return ok(null)
  const base = `${repoPath(sourceRepoOf(target))}/issues/${target.number}/labels`
  if (input.applied) {
    const reply = await session.json({
      method: 'POST',
      path: base,
      body: { labels: [...input.labels] },
      schema: Schema.Unknown,
    })
    return reply.ok ? ok(null) : reply
  }
  for (const label of input.labels) {
    const reply = await session.json({
      method: 'DELETE',
      path: `${base}/${encodeURIComponent(label)}`,
      schema: Schema.Unknown,
    })
    if (!reply.ok && reply.code !== 'not-found') return reply
  }
  return ok(null)
}

export async function setSourceIssueAssignees(
  session: SourceSession,
  target: IssueTarget,
  input: IssueAssigneesInput,
) {
  if (input.assignees.length === 0) return ok(null)
  const reply = await session.json({
    method: input.assigned ? 'POST' : 'DELETE',
    path: `${repoPath(sourceRepoOf(target))}/issues/${target.number}/assignees`,
    body: { assignees: [...input.assignees] },
    schema: Schema.Unknown,
  })
  return reply.ok ? ok(null) : reply
}
