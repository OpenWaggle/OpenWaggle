import { safeDecodeUnknown, Schema } from '@shared/schema'
import type { ChangeRequestSummary } from '@shared/types/change-request-hosted'
import { parseJson } from './gitlab-api-answer'

/*
 * A host-wide list read from one or two of GitLab's lists, merged newest-updated first without a
 * request twice. The cursor keeps where each list stopped (the cursor of the last row taken from
 * it), so a next page neither skips nor repeats a row of one list. A list whose page ran out while
 * it has more pages stops the merge: what comes after it is not known yet.
 */

export interface HostListEdge {
  readonly cursor: string
  readonly summary: ChangeRequestSummary
}

export interface HostListStream {
  /** The page's rows the driver keeps; a row GitLab sent without its node is left out. */
  readonly edges: readonly HostListEdge[]
  /** The cursor after the page's last row, kept or not. */
  readonly endCursor: string | null
  readonly hasNextPage: boolean
  readonly count: number | null
}

const CURSOR_VERSION = 1

// The version is a Number checked by hand: the GitLab module is handed only the Schema members
// its driver reads (gitlab-module.ts), and Schema.Literal was not one of them.
const CursorSchema = Schema.Struct({
  v: Schema.Number,
  lists: Schema.Array(Schema.Struct({ after: Schema.NullOr(Schema.String), done: Schema.Boolean })),
})

export type ListPosition = (typeof CursorSchema.Type)['lists'][number]

/** Each list's position; null when the cursor is not one this list gave out. */
export function readListCursor(cursor: string | undefined, lists: number) {
  if (cursor === undefined) {
    const start: ListPosition[] = Array.from({ length: lists }, () => ({
      after: null,
      done: false,
    }))
    return start
  }
  const parsed = parseJson(cursor)
  const decoded = parsed.ok ? safeDecodeUnknown(CursorSchema, parsed.value) : null
  if (decoded === null || !decoded.success) return null
  if (decoded.data.v !== CURSOR_VERSION || decoded.data.lists.length !== lists) return null
  return decoded.data.lists
}

/** The next page's cursor, or null when every list is done. */
export function writeListCursor(positions: readonly ListPosition[]) {
  if (positions.every((position) => position.done)) return null
  return JSON.stringify({ v: CURSOR_VERSION, lists: positions })
}

function keyOf(summary: ChangeRequestSummary) {
  const { owner, repository } = summary.repository
  return `${owner}/${repository}!${summary.number}`.toLowerCase()
}

/** The list whose next row is newest, or null to stop. */
function newestList(streams: readonly (HostListStream | null)[], taken: readonly number[]) {
  let newest: number | null = null
  let newestAt = ''
  for (const [index, stream] of streams.entries()) {
    if (stream === null) continue
    const head = stream.edges[taken[index] ?? 0]
    if (head === undefined) {
      if (stream.hasNextPage) return null
      continue
    }
    const at = head.summary.updatedAt ?? ''
    if (newest === null || at > newestAt) {
      newest = index
      newestAt = at
    }
  }
  return newest
}

export function mergeStreams(
  streams: readonly (HostListStream | null)[],
  positions: readonly ListPosition[],
  size: number,
) {
  const taken = streams.map(() => 0)
  const seen = new Set<string>()
  const items: ChangeRequestSummary[] = []
  while (true) {
    const index = newestList(streams, taken)
    const edge = index === null ? undefined : streams[index]?.edges[taken[index] ?? 0]
    if (index === null || edge === undefined) break
    const key = keyOf(edge.summary)
    // Past a full page a row already taken is still passed over, so the next page cannot repeat it.
    if (!seen.has(key) && items.length >= size) break
    taken[index] = (taken[index] ?? 0) + 1
    if (seen.has(key)) continue
    seen.add(key)
    items.push(edge.summary)
  }
  const next = positions.map((position, index) => {
    const stream = streams[index] ?? null
    if (stream === null) return position
    const count = taken[index] ?? 0
    const last = stream.edges[count - 1]
    // Every kept row taken: the list moves past the page, rows left out included, so a page whose
    // rows were all left out cannot give back the cursor it was asked with.
    const after = count >= stream.edges.length ? (stream.endCursor ?? last?.cursor) : last?.cursor
    const moved: ListPosition = {
      after: after ?? position.after,
      done: count >= stream.edges.length && !stream.hasNextPage,
    }
    return moved
  })
  return { items, positions: next }
}
