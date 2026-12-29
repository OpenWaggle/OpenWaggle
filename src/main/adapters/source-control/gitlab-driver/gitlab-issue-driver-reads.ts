import { Schema } from '@shared/schema'
import type {
  IssueAuthor,
  IssueComment,
  IssueRepositoryTarget,
  IssueTarget,
  IssueTemplate,
} from '@shared/types/issue-tracker'
import type { IssueHostListInput, IssueListInput } from '../../../ports/issue-tracker-driver'
import { type GitlabApi, projectSegment } from './gitlab-api-client'
import { ok } from './gitlab-driver-context'
import {
  buildGitlabIssueListQuery,
  GitlabIssueSchema,
  GitlabUserSchema,
  mapGitlabIssueDetail,
  mapGitlabIssueSummary,
  mapGitlabUser,
} from './gitlab-issue-driver-mappers'

export { GitlabIssueSchema, mapGitlabIssueDetail, mapGitlabIssueSummary }

const MAX_CANDIDATES = 100
const MAX_NOTES_PER_PAGE = 50
const MAX_TEMPLATES = 20

const GitlabNoteSchema = Schema.Struct({
  id: Schema.Number,
  body: Schema.String,
  system: Schema.optionalKey(Schema.Boolean),
  author: Schema.optionalKey(GitlabUserSchema),
  created_at: Schema.String,
  updated_at: Schema.String,
})

const GitlabLabelSchema = Schema.Struct({
  name: Schema.String,
  color: Schema.optionalKey(Schema.NullOr(Schema.String)),
  description: Schema.optionalKey(Schema.NullOr(Schema.String)),
})

const GitlabTemplateEntrySchema = Schema.Struct({
  key: Schema.String,
  name: Schema.String,
})

const GitlabTemplateBodySchema = Schema.Struct({
  name: Schema.String,
  content: Schema.String,
})

export async function readGitlabRepoIssues(api: GitlabApi, input: IssueListInput) {
  const path = `${projectSegment(input.target)}/issues`
  const query = buildGitlabIssueListQuery({
    state: input.state,
    limit: input.limit,
    ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
    ...(input.filters === undefined ? {} : { filters: input.filters }),
  })
  const reply = await api.rest({ path, query }, Schema.Array(GitlabIssueSchema))
  if (!reply.ok) return reply
  const fallback = `${input.target.owner}/${input.target.repository}`
  return ok({
    items: reply.value.map((row) => mapGitlabIssueSummary(api.host, fallback, row)),
    nextCursor: reply.nextPage,
  })
}

export async function readGitlabHostIssues(api: GitlabApi, input: IssueHostListInput) {
  const scope =
    input.involvement === 'authored'
      ? 'created_by_me'
      : input.involvement === 'assigned'
        ? 'assigned_to_me'
        : 'all'
  const query = buildGitlabIssueListQuery({
    scope,
    state: input.state,
    limit: input.limit,
    ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
    ...(input.filters === undefined ? {} : { filters: input.filters }),
  })
  const reply = await api.rest({ path: 'issues', query }, Schema.Array(GitlabIssueSchema))
  if (!reply.ok) return reply
  let items = reply.value.map((row) => mapGitlabIssueSummary(api.host, '', row))
  if (input.filters?.repositories && input.filters.repositories.length > 0) {
    const wanted = new Set(input.filters.repositories)
    items = items.filter((item) => wanted.has(item.repository))
  }
  return ok({ items, nextCursor: reply.nextPage })
}

export async function readGitlabIssueDetail(api: GitlabApi, target: IssueTarget) {
  const reply = await api.rest(
    { path: `${projectSegment(target)}/issues/${target.number}` },
    GitlabIssueSchema,
  )
  if (!reply.ok) return reply
  return ok(mapGitlabIssueDetail(api.host, `${target.owner}/${target.repository}`, reply.value))
}

export async function readGitlabIssueComments(
  api: GitlabApi,
  target: IssueTarget,
  cursor: string | null,
) {
  const reply = await api.rest(
    {
      path: `${projectSegment(target)}/issues/${target.number}/notes`,
      query: {
        sort: 'asc',
        per_page: MAX_NOTES_PER_PAGE,
        ...(cursor === null ? {} : { page: cursor }),
      },
    },
    Schema.Array(GitlabNoteSchema),
  )
  if (!reply.ok) return reply
  const items: IssueComment[] = reply.value
    .filter((note) => note.system !== true)
    .map((note) => ({
      id: String(note.id),
      author: mapGitlabUser(note.author),
      body: note.body,
      createdAt: note.created_at,
      updatedAt: note.updated_at,
      url: `https://${api.host}/${target.owner}/${target.repository}/-/issues/${target.number}#note_${note.id}`,
      reactions: [],
      viewerCanUpdate: true,
    }))
  return ok({
    items,
    nextCursor: reply.nextPage,
    totalCount: reply.total ?? items.length,
  })
}

export async function readGitlabIssueLabelCandidates(
  api: GitlabApi,
  target: IssueRepositoryTarget,
) {
  const reply = await api.rest(
    { path: `${projectSegment(target)}/labels`, query: { per_page: MAX_CANDIDATES } },
    Schema.Array(GitlabLabelSchema),
  )
  if (!reply.ok) return reply
  return ok({
    items: reply.value.map((label) => ({
      name: label.name,
      color: label.color?.replace(/^#/u, '') ?? null,
      description: label.description ?? null,
    })),
  })
}

export async function readGitlabIssueAssigneeCandidates(
  api: GitlabApi,
  target: IssueRepositoryTarget,
) {
  const reply = await api.rest(
    { path: `${projectSegment(target)}/members/all`, query: { per_page: MAX_CANDIDATES } },
    Schema.Array(GitlabUserSchema),
  )
  if (!reply.ok) return reply
  return ok({
    items: reply.value.map(mapGitlabUser).filter((entry): entry is IssueAuthor => entry !== null),
  })
}

export async function readGitlabIssueTemplates(api: GitlabApi, target: IssueRepositoryTarget) {
  const listReply = await api.rest(
    { path: `${projectSegment(target)}/templates/issues` },
    Schema.Array(GitlabTemplateEntrySchema),
  )
  if (!listReply.ok) {
    if (listReply.code === 'not-found') {
      return ok({ templates: [], blankIssuesEnabled: true, contactLinks: [] })
    }
    return listReply
  }
  const details = await Promise.all(
    listReply.value.slice(0, MAX_TEMPLATES).map(async (entry) => ({
      key: entry.key,
      detail: await api.rest(
        { path: `${projectSegment(target)}/templates/issues/${encodeURIComponent(entry.key)}` },
        GitlabTemplateBodySchema,
      ),
    })),
  )
  const templates: IssueTemplate[] = details.flatMap(({ key, detail }) =>
    detail.ok
      ? [
          {
            id: key,
            name: detail.value.name,
            description: '',
            title: '',
            body: detail.value.content,
            labels: [],
            assignees: [],
            kind: 'markdown' as const,
            fields: [],
          },
        ]
      : [],
  )
  return ok({ templates, blankIssuesEnabled: true, contactLinks: [] })
}
