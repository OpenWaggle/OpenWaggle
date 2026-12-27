import { decodeUnknownResult, Schema, type SchemaType } from '@shared/schema'
import type {
  ChangeRequestListFilters,
  ChangeRequestOutcome,
} from '@shared/types/change-request-driver'
import type {
  ChangeRequestInvolvement,
  ChangeRequestListState,
  ChangeRequestPage,
  ChangeRequestSummary,
} from '@shared/types/change-request-hosted'
import * as Result from 'effect/Result'
import type { ChangeRequestHostListInput } from '../../../ports/change-request-driver'
import { parseJsonBody } from '../github-api/github-api-response'
import { type GithubSession, ok } from './github-driver-context'
import { driverFailure } from '../change-request-driver-support'
import {
  rowRepository,
  SummaryRowSchema,
  summarySelection,
  toSummary,
} from './github-driver-pull-request'
import { pageSize } from '../change-request-driver-support'
import { PAGE_INFO, PageInfoSchema } from './github-driver-schemas'

/*
 * The requests that involve the viewer anywhere on the host, through GitHub's issue search.
 * Search ANDs its qualifiers, so "involved" runs two searches (`involves:@me`, which covers
 * authored, assigned, mentioned and commented, and `review-requested:@me`) and merges them newest
 * first. The cursor keeps each search's own position, so a page never skips or repeats a row
 * within one search.
 */

const INVOLVEMENT_SEARCHES: Readonly<Record<ChangeRequestInvolvement, readonly string[]>> = {
  involved: ['involves:@me', 'review-requested:@me'],
  authored: ['author:@me'],
  'review-requested': ['review-requested:@me'],
  assigned: ['assignee:@me'],
  mine: ['author:@me', 'assignee:@me'],
}

const STATE_QUALIFIERS: Readonly<Record<ChangeRequestListState, string>> = {
  open: 'is:open',
  closed: 'is:closed is:unmerged',
  merged: 'is:merged',
  all: '',
}

const CHECKS_QUALIFIERS: Readonly<Record<NonNullable<ChangeRequestListFilters['checks']>, string>> =
  { passing: 'status:success', failing: 'status:failure', pending: 'status:pending' }

/** A search term in quotes; a quote inside it would end the term, so it is dropped. */
function quoted(value: string) {
  return `"${value.replaceAll('"', '')}"`
}

/**
 * The list's filters as search qualifiers. Several `repo:` qualifiers widen the search (any of
 * them); several `label:` qualifiers narrow it (all of them). The filters' schema admits only
 * names GitHub allows, so no value can add a qualifier of its own.
 */
export function filterQualifiers(filters: ChangeRequestListFilters | undefined) {
  if (filters === undefined) return []
  const { repositories, draft, labels, author, checks } = filters
  return [
    ...(repositories ?? []).map((repository) => `repo:${repository}`),
    ...(draft === undefined ? [] : [`draft:${String(draft)}`]),
    ...(labels ?? []).map((label) => `label:${quoted(label)}`),
    ...(author === undefined ? [] : [`author:${author}`]),
    ...(checks === undefined ? [] : [CHECKS_QUALIFIERS[checks]]),
  ]
}

const CURSOR_VERSION = 1

/** Each search's position: the cursor after its last row taken, or done. */
const CursorSchema = Schema.Struct({
  v: Schema.Literal(CURSOR_VERSION),
  streams: Schema.Array(
    Schema.Struct({ after: Schema.NullOr(Schema.String), done: Schema.Boolean }),
  ),
})
type SearchCursor = SchemaType<typeof CursorSchema>
type StreamPosition = SearchCursor['streams'][number]

const SearchNodeSchema = Schema.Union([
  SummaryRowSchema,
  Schema.Struct({ __typename: Schema.String }),
])

const SearchReply = Schema.Struct({
  search: Schema.Struct({
    issueCount: Schema.optionalKey(Schema.Number),
    pageInfo: PageInfoSchema,
    edges: Schema.NullOr(
      Schema.Array(
        Schema.NullOr(
          Schema.Struct({ cursor: Schema.String, node: Schema.NullOr(SearchNodeSchema) }),
        ),
      ),
    ),
  }),
})

function searchQuery(cloud: boolean) {
  return `query SearchPullRequests($q: String!, $first: Int!, $after: String) {
    search(query: $q, type: ISSUE, first: $first, after: $after) {
      issueCount ${PAGE_INFO}
      edges { cursor node { __typename ... on PullRequest { ${summarySelection(cloud)} } } }
    }
  }`
}

interface SearchEdge {
  readonly cursor: string
  readonly summary: ChangeRequestSummary
}

interface StreamPage {
  readonly edges: readonly SearchEdge[]
  readonly hasNextPage: boolean
  readonly issueCount: number | null
}

function readCursor(cursor: string | undefined, streams: number) {
  const start: StreamPosition[] = Array.from({ length: streams }, () => ({
    after: null,
    done: false,
  }))
  if (cursor === undefined) return ok(start)
  const parsed = parseJsonBody(cursor)
  const decoded = parsed.ok ? decodeUnknownResult(CursorSchema, parsed.value) : null
  if (
    decoded === null ||
    !Result.isSuccess(decoded) ||
    decoded.success.streams.length !== streams
  ) {
    return driverFailure('invalid-target', 'The list cursor is not one this list gave out.')
  }
  return ok(decoded.success.streams)
}

async function readStream(
  session: GithubSession,
  input: { readonly q: string; readonly first: number; readonly after: string | null },
) {
  const reply = await session.query({
    name: 'SearchPullRequests',
    query: searchQuery(session.cloud),
    variables: { q: input.q, first: input.first, after: input.after },
    schema: SearchReply,
  })
  if (!reply.ok) return reply
  const { search } = reply.value
  const edges = (search.edges ?? []).flatMap((edge) => {
    const node = edge?.node ?? null
    if (edge === null || node === null || !('number' in node)) return []
    const summary = toSummary(rowRepository(session.host, node), node)
    return [{ cursor: edge.cursor, summary }]
  })
  const page: StreamPage = {
    edges,
    hasNextPage: search.pageInfo.hasNextPage,
    issueCount: search.issueCount ?? null,
  }
  return ok(page)
}

function requestKey(summary: ChangeRequestSummary) {
  const { owner, repository } = summary.repository
  return `${owner}/${repository}#${summary.number}`.toLowerCase()
}

/** The stream whose next row is newest; null when one that has more pages ran dry. */
function newestHead(pages: readonly (StreamPage | null)[], taken: readonly number[]) {
  let newest: number | null = null
  for (const [index, page] of pages.entries()) {
    if (page === null) continue
    const head = page.edges[taken[index] ?? 0]
    if (head === undefined) {
      if (page.hasNextPage) return null
      continue
    }
    const best = newest === null ? undefined : pages[newest]?.edges[taken[newest] ?? 0]
    if (best === undefined || (head.summary.updatedAt ?? '') > (best.summary.updatedAt ?? '')) {
      newest = index
    }
  }
  return newest
}

/** Merges the streams' rows newest first, at most `size`, and where each stream stopped. */
function mergeStreams(
  pages: readonly (StreamPage | null)[],
  positions: readonly StreamPosition[],
  size: number,
) {
  const taken = pages.map(() => 0)
  const seen = new Set<string>()
  const items: ChangeRequestSummary[] = []
  // Past a full page the loop still drops a head already taken, so the next page cannot repeat it.
  while (true) {
    const index = newestHead(pages, taken)
    const edge = index === null ? undefined : pages[index]?.edges[taken[index] ?? 0]
    if (index === null || edge === undefined) break
    const key = requestKey(edge.summary)
    if (!seen.has(key) && items.length >= size) break
    taken[index] = (taken[index] ?? 0) + 1
    if (seen.has(key)) continue
    seen.add(key)
    items.push(edge.summary)
  }
  const streams = positions.map((position, index) => {
    const page = pages[index] ?? null
    const count = taken[index] ?? 0
    if (page === null) return position
    const done = count >= page.edges.length && !page.hasNextPage
    const last = page.edges[count - 1]
    return { after: last === undefined ? position.after : last.cursor, done }
  })
  return { items, streams }
}

export async function readInvolvingViewer(
  session: GithubSession,
  input: ChangeRequestHostListInput,
) {
  const searches = INVOLVEMENT_SEARCHES[input.involvement]
  const positions = readCursor(input.cursor, searches.length)
  if (!positions.ok) return positions
  const size = pageSize(input.limit)
  const state = STATE_QUALIFIERS[input.state]
  const pages: (StreamPage | null)[] = []
  for (const [index, qualifier] of searches.entries()) {
    const position = positions.value[index]
    if (position === undefined || position.done) {
      pages.push(null)
      continue
    }
    const q = [
      'is:pr',
      state,
      qualifier,
      ...filterQualifiers(input.filters),
      'archived:false',
      'sort:updated-desc',
    ]
      .filter((part) => part.length > 0)
      .join(' ')
    const page = await readStream(session, { q, first: size, after: position.after })
    if (!page.ok) return page
    pages.push(page.value)
  }
  const merged = mergeStreams(pages, positions.value, size)
  const cursor: SearchCursor = { v: CURSOR_VERSION, streams: merged.streams }
  // One search's count is the list's; two searches overlap, so their sum is not.
  const total = searches.length === 1 ? (pages[0]?.issueCount ?? null) : null
  const page: ChangeRequestPage = {
    items: merged.items,
    nextCursor: merged.streams.every((stream) => stream.done) ? null : JSON.stringify(cursor),
    ...(total === null ? {} : { totalCount: total }),
  }
  const outcome: ChangeRequestOutcome<ChangeRequestPage> = ok(page)
  return outcome
}
