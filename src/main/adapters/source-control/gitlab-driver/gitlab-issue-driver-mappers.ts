import { Schema, type SchemaType } from '@shared/schema'
import type {
  IssueAuthor,
  IssueDetail,
  IssueFixedBy,
  IssueListFilters,
  IssueListState,
  IssueSummary,
} from '@shared/types/issue-tracker'
import { httpsLink, pageSize } from '../change-request-driver-support'

export const GitlabUserSchema = Schema.NullOr(
  Schema.Struct({
    username: Schema.String,
    name: Schema.optionalKey(Schema.NullOr(Schema.String)),
    avatar_url: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
)

export const GitlabIssueSchema = Schema.Struct({
  iid: Schema.Number,
  title: Schema.String,
  description: Schema.optionalKey(Schema.NullOr(Schema.String)),
  state: Schema.String,
  web_url: Schema.String,
  author: Schema.optionalKey(GitlabUserSchema),
  assignees: Schema.optionalKey(Schema.Array(GitlabUserSchema)),
  labels: Schema.optionalKey(Schema.Array(Schema.String)),
  user_notes_count: Schema.optionalKey(Schema.Number),
  discussion_locked: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  created_at: Schema.String,
  updated_at: Schema.String,
  closed_at: Schema.optionalKey(Schema.NullOr(Schema.String)),
  references: Schema.optionalKey(Schema.Struct({ full: Schema.optionalKey(Schema.String) })),
})

/** One merge request of `GET …/issues/:iid/closed_by`. */
export const GitlabClosedByMergeRequestSchema = Schema.Struct({
  iid: Schema.Number,
  title: Schema.String,
  state: Schema.String,
  web_url: Schema.String,
  draft: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  work_in_progress: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
})

const MAX_FIXED_BY = 5

function mapClosedByState(raw: SchemaType<typeof GitlabClosedByMergeRequestSchema>) {
  const state = raw.state.toLowerCase()
  const result: IssueFixedBy['state'] =
    state === 'merged'
      ? 'merged'
      : state === 'opened'
        ? raw.draft === true || raw.work_in_progress === true
          ? 'draft'
          : 'open'
        : 'closed'
  return result
}

/** The merge requests that will close an issue, newest first, at most five. */
export function mapGitlabFixedBy(
  rows: readonly SchemaType<typeof GitlabClosedByMergeRequestSchema>[],
) {
  const mapped: IssueFixedBy[] = rows
    .toSorted((a, b) => b.iid - a.iid)
    .flatMap((row) => {
      const url = httpsLink(row.web_url)
      return url === null
        ? []
        : [{ url, number: row.iid, title: row.title, state: mapClosedByState(row) }]
    })
    .slice(0, MAX_FIXED_BY)
  return mapped
}

export function mapGitlabUser(user: SchemaType<typeof GitlabUserSchema> | undefined) {
  if (user === undefined || user === null) return null
  const author: IssueAuthor = {
    login: user.username,
    name: user.name ?? null,
    avatarUrl: user.avatar_url ?? null,
  }
  return author
}

/**
 * GitLab's `web_url` is `/-/issues/N`, `/-/issues/incident/N` or `/-/work_items/N` by version and
 * issue type. Every row and detail carries the one `/-/issues/N` address the page opens (the
 * lazy GitLab module reads no shared parser: a helper the main bundle holds would be a peer).
 */
const ISSUE_ADDRESS_KINDS = /\/-\/(?:issues\/incident|work_items)\/(\d+)(?=[/?#]|$)/u

function issueAddress(webUrl: string) {
  return webUrl.replace(ISSUE_ADDRESS_KINDS, '/-/issues/$1')
}

function repoFromIssue(raw: SchemaType<typeof GitlabIssueSchema>, fallback: string) {
  const full = raw.references?.full
  if (full !== undefined) {
    const hash = full.lastIndexOf('#')
    if (hash > 0) return full.slice(0, hash)
  }
  try {
    const parsed = new URL(raw.web_url)
    const match = /^\/(.+?)\/-\/(?:issues(?:\/incident)?|work_items)\/\d+/u.exec(parsed.pathname)
    if (match?.[1]) return match[1]
  } catch {
    // Fall back to known repository path.
  }
  return fallback
}

export function mapGitlabIssueSummary(
  host: string,
  fallbackRepository: string,
  raw: SchemaType<typeof GitlabIssueSchema>,
) {
  const repository = repoFromIssue(raw, fallbackRepository)
  const assignees = (raw.assignees ?? [])
    .map(mapGitlabUser)
    .filter((entry): entry is IssueAuthor => entry !== null)
  const summary: IssueSummary = {
    tracker: 'gitlab',
    host,
    repository,
    number: raw.iid,
    url:
      httpsLink(issueAddress(raw.web_url)) ?? `https://${host}/${repository}/-/issues/${raw.iid}`,
    title: raw.title,
    state: raw.state.toLowerCase() === 'closed' ? 'closed' : 'open',
    stateReason: null,
    author: mapGitlabUser(raw.author),
    assignees,
    labels: (raw.labels ?? []).map((name) => ({ name, color: null, description: null })),
    commentCount: raw.user_notes_count ?? 0,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
    closedAt: raw.closed_at ?? null,
  }
  return summary
}

export function mapGitlabIssueDetail(
  host: string,
  fallbackRepository: string,
  raw: SchemaType<typeof GitlabIssueSchema>,
) {
  const detail: IssueDetail = {
    ...mapGitlabIssueSummary(host, fallbackRepository, raw),
    body: raw.description ?? '',
    reactions: [],
    locked: raw.discussion_locked === true,
  }
  return detail
}

function gitlabStateParam(state: IssueListState) {
  if (state === 'open') return 'opened'
  if (state === 'closed') return 'closed'
  return 'all'
}

export function buildGitlabIssueListQuery(input: {
  readonly state: IssueListState
  readonly limit: number
  readonly cursor?: string
  readonly filters?: IssueListFilters
  readonly scope?: string
}) {
  const { filters } = input
  return {
    ...(input.scope === undefined ? {} : { scope: input.scope }),
    state: gitlabStateParam(input.state),
    per_page: pageSize(input.limit),
    order_by: 'updated_at',
    sort: 'desc',
    ...(input.cursor === undefined ? {} : { page: input.cursor }),
    ...(filters?.labels && filters.labels.length > 0 ? { labels: filters.labels.join(',') } : {}),
    ...(filters?.author === undefined ? {} : { author_username: filters.author }),
    ...(filters?.assignee === undefined ? {} : { assignee_username: filters.assignee }),
    ...(filters?.search === undefined ? {} : { search: filters.search }),
  }
}
