import { useState } from 'react'
import type { SyncedCopies } from '../lib/pull-request-synced-rows'
import type { PullRequestLists } from './usePullRequestLists'

/*
 * The copies the detail's switch shows for the open request (ADR 0109). The lists hold a pair only
 * while both copies are in a settled answer, so the switch keeps the last pair of the open address
 * while the lists are read again (a filter's lists that have not answered yet) or a copy's host
 * fails, and lets it go once a fresh answer, every view settled and both copies' hosts read, has
 * no pair: the copies parted, closed, or the filter leaves one out. It never shows a pair it has
 * not seen, so a link opened before the lists answer shows no switch until they do.
 */

function sameCopies(left: SyncedCopies | undefined, right: SyncedCopies | undefined) {
  return left?.opened.url === right?.opened.url && left?.other.url === right?.other.url
}

function holds(copies: SyncedCopies | undefined, url: string | null) {
  return url !== null && (copies?.opened.url === url || copies?.other.url === url)
}

/** Every view answered and is not being read again, and neither copy's host failed in it. */
function answeredFresh(lists: PullRequestLists, copies: SyncedCopies) {
  const hosts = new Set([copies.opened.repository.host, copies.other.repository.host])
  return [lists.review, lists.mine, lists.involved].every(
    (read) =>
      read.result !== null &&
      read.error === null &&
      !read.refreshing &&
      read.result.hosts.every((part) => part.outcome.ok || !hosts.has(part.host)),
  )
}

/** The open request's two copies for the switch, kept across reads that do not settle it. */
export function useShownCopies(lists: PullRequestLists, selected: string | null) {
  const current = selected === null ? undefined : lists.copies.get(selected)
  const [kept, setKept] = useState<SyncedCopies | undefined>(current)
  const keeps =
    kept !== undefined && holds(kept, selected) && !answeredFresh(lists, kept) ? kept : undefined
  const next = current ?? keeps
  // Remembered from this render for the next, as React allows: set while rendering, compared first.
  if (!sameCopies(next, kept)) setKept(next)
  return next
}
