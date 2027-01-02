import { Schema } from '@shared/schema'
import type {
  IssueAuthor,
  IssueComment,
  IssueRepositoryTarget,
  IssueTarget,
  IssueTemplate,
} from '@shared/types/issue-tracker'
import type { IssueHostListInput, IssueListInput } from '../../../ports/issue-tracker-driver'
import { driverFailure } from '../change-request-driver-support'
import { type GitlabApi, projectSegment } from './gitlab-api-client'
import { ok } from './gitlab-driver-context'
import {
  buildGitlabIssueListQuery,
  GitlabClosedByMergeRequestSchema,
  GitlabIssueSchema,
  GitlabUserSchema,
  mapGitlabFixedBy,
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

function filterGitlabRepositories(
  items: readonly ReturnType<typeof mapGitlabIssueSummary>[],
  repositories: readonly string[] | undefined,
) {
  if (!repositories || repositories.length === 0) return items
  const wanted = new Set(repositories)
  return items.filter((item) => wanted.has(item.repository))
}

async function readGitlabScopedHostIssues(
  api: GitlabApi,
  input: IssueHostListInput,
  scope: 'created_by_me' | 'assigned_to_me',
  includeCursor: boolean,
) {
  const query = buildGitlabIssueListQuery({
    scope,
    state: input.state,
    limit: input.limit,
    ...(includeCursor && input.cursor !== undefined ? { cursor: input.cursor } : {}),
    ...(input.filters === undefined ? {} : { filters: input.filters }),
  })
  const reply = await api.rest({ path: 'issues', query }, Schema.Array(GitlabIssueSchema))
  if (!reply.ok) return reply
  const items = filterGitlabRepositories(
    reply.value.map((row) => mapGitlabIssueSummary(api.host, '', row)),
    input.filters?.repositories,
  )
  return ok({ items, nextCursor: includeCursor ? reply.nextPage : null })
}

export async function readGitlabHostIssues(api: GitlabApi, input: IssueHostListInput) {
  if (input.involvement === 'mentioned') {
    return driverFailure(
      'unsupported',
      'GitLab does not support listing issues where you were mentioned across the host.',
    )
  }
  if (input.involvement === 'authored') {
    return readGitlabScopedHostIssues(api, input, 'created_by_me', true)
  }
  if (input.involvement === 'assigned') {
    return readGitlabScopedHostIssues(api, input, 'assigned_to_me', true)
  }
  // Never pass `scope=all` to GET /issues (on gitlab.com it returns all public issues).
  const [authored, assigned] = await Promise.all([
    readGitlabScopedHostIssues(api, input, 'created_by_me', false),
    readGitlabScopedHostIssues(api, input, 'assigned_to_me', false),
  ])
  if (!authored.ok) return authored
  if (!assigned.ok) return assigned
  const deduped = new Map<string, ReturnType<typeof mapGitlabIssueSummary>>()
  for (const item of [...authored.value.items, ...assigned.value.items]) {
    deduped.set(`${item.repository.toLowerCase()}#${item.number}`, item)
  }
  const items = [...deduped.values()]
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, input.limit)
  return ok({ items, nextCursor: null })
}

export async function readGitlabIssueDetail(api: GitlabApi, target: IssueTarget) {
  const reply = await api.rest(
    { path: `${projectSegment(target)}/issues/${target.number}` },
    GitlabIssueSchema,
  )
  if (!reply.ok) return reply
  const detail = mapGitlabIssueDetail(api.host, `${target.owner}/${target.repository}`, reply.value)
  // A background read (the issue watch's, every two minutes) never shows the link, so it does not ask.
  if (target.background === true) return ok(detail)
  // Best effort: an older GitLab or a refused read leaves the link out, never fails the detail.
  const closedBy = await api.rest(
    { path: `${projectSegment(target)}/issues/${target.number}/closed_by` },
    Schema.Array(GitlabClosedByMergeRequestSchema),
  )
  const fixedBy = closedBy.ok ? mapGitlabFixedBy(closedBy.value) : []
  return ok(fixedBy.length === 0 ? detail : { ...detail, fixedBy })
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
