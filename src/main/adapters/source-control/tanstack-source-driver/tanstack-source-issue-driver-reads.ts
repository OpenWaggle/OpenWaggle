import { Schema, type SchemaType } from '@shared/schema'
import type {
  IssueAuthor,
  IssueComment,
  IssueDetail,
  IssueInvolvement,
  IssueListFilters,
  IssueListState,
  IssueRepositoryTarget,
  IssueSummary,
  IssueTarget,
} from '@shared/types/issue-tracker'
import type { IssueHostListInput, IssueListInput } from '../../../ports/issue-tracker-driver'
import { driverFailure, httpsLink, pageSize } from '../change-request-driver-support'
import { ok, pagedSchema, repoPath, type SourceSession } from './source-driver-context'
import { isoTime } from './source-driver-pull'
import { isHeld, SearchRowsSchema, type SourceSearchRow } from './source-driver-schemas'

const SEARCH_LIMIT = 100
const Moderation = Schema.optionalKey(Schema.NullOr(Schema.String))

export const SourceIssueSchema = Schema.Struct({
  number: Schema.Number,
  title: Schema.String,
  body: Schema.optionalKey(Schema.NullOr(Schema.String)),
  state: Schema.String,
  author: Schema.optionalKey(Schema.NullOr(Schema.String)),
  assignees: Schema.optionalKey(Schema.Array(Schema.String)),
  labels: Schema.optionalKey(Schema.Array(Schema.String)),
  /** A list row's comment count; a single issue's answer gives its `timeline` instead. */
  comments: Schema.optionalKey(Schema.Number),
  locked: Schema.optionalKey(Schema.Boolean),
  createdAt: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  updatedAt: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  closedAt: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  htmlUrl: Schema.optionalKey(Schema.String),
  moderation: Moderation,
})

const SourceIssueCommentSchema = Schema.Struct({
  id: Schema.Union([Schema.String, Schema.Number]),
  body: Schema.NullOr(Schema.String),
  author: Schema.optionalKey(Schema.NullOr(Schema.String)),
  createdAt: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  updatedAt: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  htmlUrl: Schema.optionalKey(Schema.String),
  moderation: Moderation,
})

const SourceLabelSchema = Schema.Struct({
  name: Schema.String,
  color: Schema.optionalKey(Schema.NullOr(Schema.String)),
  description: Schema.optionalKey(Schema.NullOr(Schema.String)),
})

const SourceCollaboratorSchema = Schema.Struct({
  username: Schema.String,
  displayName: Schema.optionalKey(Schema.NullOr(Schema.String)),
})

function sourceRepoOf(target: IssueRepositoryTarget) {
  return {
    provider: 'tanstack-source' as const,
    host: target.host,
    owner: target.owner,
    repository: target.repository,
  }
}

function toAuthor(login: string | null | undefined) {
  if (!login) return null
  const author: IssueAuthor = { login, name: null, avatarUrl: null }
  return author
}

function defaultIssueUrl(host: string, repository: string, number: number) {
  return `https://${host}/@${repository}/issues/${number}`
}

export function mapSourceIssueSummary(
  host: string,
  repository: string,
  raw: SchemaType<typeof SourceIssueSchema>,
) {
  const created = isoTime(raw.createdAt) ?? new Date(0).toISOString()
  const updated = isoTime(raw.updatedAt) ?? created
  const summary: IssueSummary = {
    tracker: 'tanstack-source',
    host,
    repository,
    number: raw.number,
    url: httpsLink(raw.htmlUrl) ?? defaultIssueUrl(host, repository, raw.number),
    title: raw.title,
    state: raw.state.toLowerCase() === 'closed' ? 'closed' : 'open',
    stateReason: null,
    author: toAuthor(raw.author),
    assignees: (raw.assignees ?? []).map((login) => ({ login, name: null, avatarUrl: null })),
    labels: (raw.labels ?? []).map((name) => ({ name, color: null, description: null })),
    commentCount: raw.comments ?? 0,
    createdAt: created,
    updatedAt: updated,
    closedAt: isoTime(raw.closedAt),
  }
  return summary
}

export function mapSourceIssueDetail(
  host: string,
  repository: string,
  raw: SchemaType<typeof SourceIssueSchema>,
) {
  const detail: IssueDetail = {
    ...mapSourceIssueSummary(host, repository, raw),
    body: raw.body ?? '',
    reactions: [],
    locked: raw.locked === true,
  }
  return detail
}

export const HELD_ISSUE_MESSAGE =
  'This issue is held for moderation on TanStack Source. Review it on TanStack Source.'

function matchesRepoIssueFilters(issue: IssueSummary, filters: IssueListFilters | undefined) {
  if (filters === undefined) return true
  const labelsOk =
    !filters.labels?.length ||
    filters.labels.every((want) =>
      issue.labels.some((l) => l.name.toLowerCase() === want.toLowerCase()),
    )
  const authorOk =
    !filters.author || (issue.author?.login.toLowerCase() ?? '') === filters.author.toLowerCase()
  const assigneeOk =
    !filters.assignee ||
    issue.assignees.some((a) => a.login.toLowerCase() === filters.assignee?.toLowerCase())
  const needle = filters.search?.toLowerCase()
  const searchOk =
    !needle || issue.title.toLowerCase().includes(needle) || String(issue.number).includes(needle)
  return labelsOk && authorOk && assigneeOk && searchOk
}

/**
 * A repository's issues, newest first. Source answers `{ items, next }`, a hundred rows a page and
 * taking no page size, and `next` goes back as `?cursor=`, so a page may carry more than the
 * list's `limit`. The row says its comment count as `comments`.
 */
export async function readSourceRepoIssues(session: SourceSession, input: IssueListInput) {
  const cursor = input.cursor ?? null
  const reply = await session.json({
    path: `${repoPath(sourceRepoOf(input.target))}/issues`,
    query: { state: input.state, ...(cursor === null ? {} : { cursor }) },
    schema: pagedSchema(SourceIssueSchema),
  })
  if (!reply.ok) return reply
  const repoName = `${input.target.owner}/${input.target.repository}`
  const items = reply.value.items
    .filter((row) => !isHeld(row))
    .map((row) => mapSourceIssueSummary(session.host, repoName, row))
    .filter((issue) => matchesRepoIssueFilters(issue, input.filters))
  return ok({ items, nextCursor: reply.value.items.length === 0 ? null : reply.value.next })
}

const ROLE_BY_INVOLVEMENT: Readonly<Record<IssueInvolvement | 'all', readonly string[]>> = {
  involved: ['author', 'assignee', 'mention'],
  authored: ['author'],
  assigned: ['assignee'],
  mentioned: ['mention'],
  all: ['author', 'assignee', 'mention'],
}

function matchesRepoAndLabels(row: SourceSearchRow, filters: IssueListFilters) {
  if (filters.repositories && filters.repositories.length > 0) {
    const repoLower = row.repo.toLowerCase()
    if (!filters.repositories.some((repo) => repo.toLowerCase() === repoLower)) return false
  }
  if (filters.labels && filters.labels.length > 0) {
    const carried = new Set(row.labels ?? [])
    if (!filters.labels.every((label) => carried.has(label))) return false
  }
  return true
}

function keepSearchRow(
  row: SourceSearchRow,
  state: IssueListState,
  filters: IssueListFilters | undefined,
) {
  if (row.kind !== 'issue') return false
  if (state !== 'all' && row.state !== state) return false
  if (filters === undefined) return true
  if (!matchesRepoAndLabels(row, filters)) return false
  if (filters.author && (row.author ?? '').toLowerCase() !== filters.author.toLowerCase()) {
    return false
  }
  if (filters.search && !row.title.toLowerCase().includes(filters.search.toLowerCase())) {
    return false
  }
  return true
}

export async function readSourceHostIssues(session: SourceSession, input: IssueHostListInput) {
  const rows = new Map<string, SourceSearchRow>()
  for (const role of ROLE_BY_INVOLVEMENT[input.involvement]) {
    const reply = await session.json({
      path: '/search/issues',
      query: { kind: 'issue', state: input.state, limit: SEARCH_LIMIT, [role]: '@me' },
      schema: SearchRowsSchema,
    })
    if (!reply.ok) return reply
    for (const row of reply.value) {
      if (row.repo.includes('/') && keepSearchRow(row, input.state, input.filters)) {
        rows.set(`${row.repo.toLowerCase()}#${row.number}`, row)
      }
    }
  }
  const merged = [...rows.values()]
    .toSorted((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    .slice(0, pageSize(input.limit))
  const items: IssueSummary[] = merged.map((row) => {
    const updated = isoTime(row.updatedAt) ?? new Date(0).toISOString()
    return {
      tracker: 'tanstack-source',
      host: session.host,
      repository: row.repo,
      number: row.number,
      url: httpsLink(row.htmlUrl) ?? defaultIssueUrl(session.host, row.repo, row.number),
      title: row.title,
      state: row.state === 'closed' ? 'closed' : 'open',
      stateReason: null,
      author: toAuthor(row.author),
      assignees: [],
      labels: (row.labels ?? []).map((name) => ({ name, color: null, description: null })),
      commentCount: 0,
      createdAt: updated,
      updatedAt: updated,
      closedAt: null,
    }
  })
  return ok({ items, nextCursor: null })
}

export async function readSourceIssueDetail(session: SourceSession, target: IssueTarget) {
  const reply = await session.json({
    path: `${repoPath(sourceRepoOf(target))}/issues/${target.number}`,
    schema: SourceIssueSchema,
  })
  if (!reply.ok) return reply
  if (isHeld(reply.value)) {
    return driverFailure('not-found', HELD_ISSUE_MESSAGE)
  }
  return ok(mapSourceIssueDetail(session.host, `${target.owner}/${target.repository}`, reply.value))
}

export async function readSourceIssueComments(session: SourceSession, target: IssueTarget) {
  const detail = await readSourceIssueDetail(session, target)
  if (!detail.ok) return detail
  const reply = await session.json({
    path: `${repoPath(sourceRepoOf(target))}/issues/${target.number}/comments`,
    schema: Schema.Array(SourceIssueCommentSchema),
  })
  if (!reply.ok) return reply
  const items: IssueComment[] = reply.value
    .filter((comment) => !isHeld(comment) && comment.body !== null)
    .map((comment) => {
      const created = isoTime(comment.createdAt) ?? new Date(0).toISOString()
      return {
        id: String(comment.id),
        author: toAuthor(comment.author),
        body: comment.body ?? '',
        createdAt: created,
        updatedAt: isoTime(comment.updatedAt) ?? created,
        url: httpsLink(comment.htmlUrl),
        reactions: [],
        viewerCanUpdate: true,
      }
    })
  return ok({ items, nextCursor: null, totalCount: items.length })
}

export async function readSourceIssueLabelCandidates(
  session: SourceSession,
  target: IssueRepositoryTarget,
) {
  const reply = await session.json({
    path: `${repoPath(sourceRepoOf(target))}/labels`,
    schema: Schema.Array(SourceLabelSchema),
  })
  if (!reply.ok) return reply
  return ok({
    items: reply.value.map((label) => ({
      name: label.name,
      color: label.color ?? null,
      description: label.description ?? null,
    })),
  })
}

export async function readSourceIssueAssigneeCandidates(
  session: SourceSession,
  target: IssueRepositoryTarget,
) {
  const reply = await session.json({
    path: `${repoPath(sourceRepoOf(target))}/collaborators`,
    schema: Schema.Array(SourceCollaboratorSchema),
  })
  if (!reply.ok) return reply
  return ok({
    items: reply.value.map((user) => ({
      login: user.username,
      name: user.displayName ?? null,
      avatarUrl: null,
    })),
  })
}
