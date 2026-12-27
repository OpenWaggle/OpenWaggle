import type { ChangeRequestPageList, ChangeRequestPageRow } from '@shared/types/change-request-page'
import { openedCopy, syncedPairs, syncedRequestKey } from '@shared/utils/synced-change-requests'

/*
 * One row for a request synced between GitHub and TanStack Source (ADR 0109): the rule is
 * `syncedPairs`, the one the Host's Sidebar figure counts by. The row shows the copy it opens, by
 * `openedCopy`, and keeps the other for its control and the detail's switch. Pairs come from
 * every view the page read, so a request counts once in each tab and group even when one host
 * lists it in a view and the other host does not (the person was asked for review on one host).
 */

/** A request's two copies: the one its row opens, and the other. */
export interface SyncedCopies {
  readonly opened: ChangeRequestPageRow
  readonly other: ChangeRequestPageRow
}

/** Each copy's address with its request's two copies; empty when nothing is synced. */
export type SyncedCopiesByUrl = ReadonlyMap<string, SyncedCopies>

export const NO_SYNCED_COPIES: SyncedCopiesByUrl = new Map()

/** The synced requests among every row the page read: each view's pages. */
export function syncedCopiesOf(lists: readonly (ChangeRequestPageList | null)[]) {
  const rows = new Map<string, ChangeRequestPageRow>()
  for (const part of lists.flatMap((list) => list?.hosts ?? [])) {
    if (!part.outcome.ok) continue
    for (const row of part.outcome.value.items) {
      // A view whose answer had no head for a row must not hide the head another view read.
      const seen = rows.get(row.url)
      if (seen === undefined || (seen.headCommit === null && row.headCommit !== null)) {
        rows.set(row.url, row)
      }
    }
  }
  const copies = new Map<string, SyncedCopies>()
  for (const pair of syncedPairs([...rows.values()])) {
    const chosen = openedCopy(pair)
    copies.set(pair.github.url, chosen)
    copies.set(pair.source.url, chosen)
  }
  const byUrl: SyncedCopiesByUrl = copies
  return byUrl
}

/** A row as the list draws it: the copy it opens, with the other copy of a synced request. */
export type PullRequestRowData = ChangeRequestPageRow & {
  readonly otherCopy?: ChangeRequestPageRow
}

/** The later of two update times; a time the host did not give loses. */
function laterTime(left: string | null, right: string | null) {
  const leftMs = left === null ? Number.NaN : Date.parse(left)
  const rightMs = right === null ? Number.NaN : Date.parse(right)
  return Number.isNaN(leftMs) || rightMs > leftMs ? right : left
}

/**
 * A host's row as the list draws it: its request's opened copy when it is synced, with the later
 * update time of its two copies, so the row's place does not hang on which host synced last.
 */
export function rowOf(row: ChangeRequestPageRow, copies: SyncedCopiesByUrl) {
  const synced = copies.get(row.url)
  if (synced === undefined) return row
  const { opened, other } = synced
  const drawn: PullRequestRowData = {
    ...opened,
    updatedAt: laterTime(opened.updatedAt, other.updatedAt),
    otherCopy: other,
  }
  return drawn
}

/** Every address a row stands for: its own, and its other copy's. */
export function rowUrls(row: PullRequestRowData) {
  return row.otherCopy === undefined ? [row.url] : [row.url, row.otherCopy.url]
}

/**
 * The addresses whose linked Sessions `rows` show: every row's own first, then the other copies',
 * so a read of the first 100 (`MAX_LINKED_SESSION_KEYS`) holds the own copy of up to 100 rows.
 */
export function linkedSessionUrls(rows: readonly PullRequestRowData[]) {
  return [
    ...rows.map((row) => row.url),
    ...rows.flatMap((row) => (row.otherCopy === undefined ? [] : [row.otherCopy.url])),
  ]
}

/** Which rows claim their request's key first: a joined row, then a GitHub row, then the rest. */
const CLAIMS = ['joined', 'github', 'other'] as const

function claimOrder(row: PullRequestRowData) {
  if (row.otherCopy !== undefined) return CLAIMS.indexOf('joined')
  return CLAIMS.indexOf(row.repository.provider === 'github' ? 'github' : 'other')
}

/**
 * Each row's React key, in the order of `rows`: its request's path and number while no other row
 * of the list holds them, so a row keeps its element, and its focus, when its other copy joins it,
 * whichever copy came first. A joined row claims the key first, then a GitHub row, so when a pair
 * parts, the GitHub copy keeps the element. A row whose key is taken (a copy at another head, a
 * second host of the same provider) and a GitLab row are keyed by their address.
 */
export function rowKeys(rows: readonly PullRequestRowData[]) {
  const keys = new Map<PullRequestRowData, string>()
  const claimed = new Set<string>()
  for (const row of [...rows].sort((left, right) => claimOrder(left) - claimOrder(right))) {
    const request = syncedRequestKey(row)
    const free = request !== null && !claimed.has(request)
    if (free) claimed.add(request)
    keys.set(row, free ? `request:${request}` : row.url)
  }
  return rows.map((row) => keys.get(row) ?? row.url)
}
