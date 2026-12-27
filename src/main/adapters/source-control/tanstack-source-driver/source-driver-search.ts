import { decodeUnknownResult, Schema } from '@shared/schema'
import type {
  SourceControlProviderId,
  SourceControlRepositoryIdentity,
} from '@shared/types/change-request'
import type { ChangeRequestListFilters } from '@shared/types/change-request-driver'
import type {
  ChangeRequestInvolvement,
  ChangeRequestListState,
  ChangeRequestPage,
  ChangeRequestSummary,
} from '@shared/types/change-request-hosted'
import * as Result from 'effect/Result'
import type { ChangeRequestHostListInput } from '../../../ports/change-request-driver'
import { parseJsonBody } from '../github-api/github-api-response'
import { driverFailure } from '../github-driver/github-driver-failure'
import { httpsLink, pageSize } from '../change-request-driver-support'
import { ok, type SourceSession } from './source-driver-context'
import { isoTime, pullUrl, requestState } from './source-driver-pull'
import { SearchRowsSchema, type SourceSearchRow } from './source-driver-schemas'

/*
 * The requests that involve the viewer across the host, through `GET /search/issues`. It counts
 * the GitHub accounts linked to the person, which `/user/items` does not, so a synced request the
 * person opened on GitHub is theirs here too. Search answers at most 100 rows, newest updated
 * first, with no cursor: this list pages through those rows itself. Search names no branches,
 * so a row's base and head are empty, and its checks and mergeability unknown.
 *
 * Each involvement is one search per role ("involved" ANDs nothing, so it runs four), merged
 * newest first. The filters go to Source where it takes them, and the driver applies each one
 * to the rows as well, since several labels, several repositories or an author beside `@me`
 * have no single parameter.
 */

const SEARCH_LIMIT = 100

type Role = 'author' | 'assignee' | 'reviewRequested' | 'mention'

const INVOLVEMENT_ROLES: Readonly<Record<ChangeRequestInvolvement, readonly Role[]>> = {
  involved: ['author', 'assignee', 'reviewRequested', 'mention'],
  authored: ['author'],
  'review-requested': ['reviewRequested'],
  assigned: ['assignee'],
  mine: ['author', 'assignee'],
}

/** Source's search states; closed includes merged. */
const SEARCH_STATES: Readonly<Record<ChangeRequestListState, string>> = {
  open: 'open',
  closed: 'closed',
  merged: 'closed',
  all: 'all',
}

const CURSOR_VERSION = 1
const CursorSchema = Schema.Struct({ v: Schema.Literal(CURSOR_VERSION), offset: Schema.Number })

function readOffset(cursor: string | undefined) {
  if (cursor === undefined) return ok(0)
  const parsed = parseJsonBody(cursor)
  const decoded = parsed.ok ? decodeUnknownResult(CursorSchema, parsed.value) : null
  if (decoded === null || !Result.isSuccess(decoded) || decoded.success.offset < 0) {
    return driverFailure('invalid-target', 'The list cursor is not one this list gave out.')
  }
  return ok(decoded.success.offset)
}

function ownerOf(name: string) {
  return name.split('/')[0] ?? ''
}

/** What Source narrows itself: one label, one owner, draft and an author beside the role. */
function searchQuery(role: Role, state: ChangeRequestListState, filters: ChangeRequestListFilters) {
  const owners = new Set((filters.repositories ?? []).map(ownerOf))
  const [owner] = owners
  const [label] = filters.labels ?? []
  return {
    kind: 'pull',
    state: SEARCH_STATES[state],
    limit: SEARCH_LIMIT,
    [role]: '@me',
    ...(filters.draft === undefined ? {} : { draft: filters.draft }),
    ...(label === undefined ? {} : { label }),
    ...(owners.size === 1 && owner !== undefined ? { owner } : {}),
    ...(filters.author === undefined || role === 'author' ? {} : { author: filters.author }),
  }
}

function sameName(left: string, right: string) {
  return left.toLowerCase() === right.toLowerCase()
}

/** Whether a row passes the state and every filter. */
function keeps(
  row: SourceSearchRow,
  state: ChangeRequestListState,
  filters: ChangeRequestListFilters,
) {
  if (row.kind !== 'pull' || (state !== 'all' && row.state !== state)) return false
  const { repositories, draft, labels, author } = filters
  if (repositories !== undefined && !repositories.some((name) => sameName(name, row.repo))) {
    return false
  }
  if (draft !== undefined && (row.draft === true) !== draft) return false
  const carried = new Set(row.labels)
  if (labels !== undefined && !labels.every((label) => carried.has(label))) return false
  return author === undefined || sameName(author, row.author ?? '')
}

function rowRepository(provider: SourceControlProviderId, host: string, name: string) {
  const slash = name.indexOf('/')
  const repository: SourceControlRepositoryIdentity = {
    provider,
    host,
    owner: name.slice(0, slash),
    repository: name.slice(slash + 1),
  }
  return repository
}

function toSummary(provider: SourceControlProviderId, host: string, row: SourceSearchRow) {
  const summary: ChangeRequestSummary = {
    repository: rowRepository(provider, host, row.repo),
    number: row.number,
    title: row.title,
    url: httpsLink(row.htmlUrl) ?? pullUrl(rowRepository(provider, host, row.repo), row.number),
    baseRef: '',
    headRef: '',
    state: requestState(row.state, row.draft === true),
    headCommit: null,
    author: row.author ?? null,
    reviewDecision: 'unknown',
    mergeability: 'unknown',
    checksState: 'unknown',
    updatedAt: isoTime(row.updatedAt),
    labels: (row.labels ?? []).map((name) => ({ name })),
  }
  return summary
}

export async function readInvolvingViewer(
  session: SourceSession,
  input: ChangeRequestHostListInput,
) {
  const offset = readOffset(input.cursor)
  if (!offset.ok) return offset
  const filters = input.filters ?? {}
  const rows = new Map<string, SourceSearchRow>()
  let capped = false
  for (const role of INVOLVEMENT_ROLES[input.involvement]) {
    const reply = await session.json({
      path: '/search/issues',
      query: searchQuery(role, input.state, filters),
      schema: SearchRowsSchema,
    })
    if (!reply.ok) return reply
    capped ||= reply.value.length >= SEARCH_LIMIT
    for (const row of reply.value) {
      if (row.repo.includes('/') && keeps(row, input.state, filters)) {
        rows.set(`${row.repo.toLowerCase()}#${row.number}`, row)
      }
    }
  }
  const merged = [...rows.values()].toSorted((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
  const size = pageSize(input.limit)
  const end = offset.value + size
  const { provider, host } = input.target
  const page: ChangeRequestPage = {
    items: merged.slice(offset.value, end).map((row) => toSummary(provider, host, row)),
    nextCursor: end < merged.length ? JSON.stringify({ v: CURSOR_VERSION, offset: end }) : null,
    // Past 100 rows of one search, Source has more than it answered, so there is no count.
    ...(capped ? {} : { totalCount: merged.length }),
  }
  return ok(page)
}
