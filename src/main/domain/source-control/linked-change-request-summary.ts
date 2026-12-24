import type {
  LinkedChangeRequest,
  LinkedChangeRequestSource,
} from '@shared/types/linked-change-request'

/*
 * What a sidebar row shows of one Session's Linked change requests: which request is the row's
 * own, and whether the Session's agent is waiting on checks. Both come from what the Host already
 * stored (the follower's snapshots, the watches' last reads), so every window agrees.
 */

/** The Session's own work first: its branch, then what it created, then what the person linked. */
const SOURCE_RANK: Readonly<Record<LinkedChangeRequestSource, number>> = {
  branch: 0,
  composer: 1,
  'agent-tool': 1,
  'shell-command': 1,
  person: 2,
}

/** A request not merged or closed, or one the Host has not read yet. */
function isLive(link: LinkedChangeRequest) {
  const state = link.snapshot?.state ?? null
  return state !== 'merged' && state !== 'closed'
}

/**
 * A plain link: no provider, or no number. It never has a state, so without this it would count
 * as live and take the row's glyph from every real request.
 */
function isPlain(link: LinkedChangeRequest) {
  return link.identity.provider === null || link.identity.number === null
}

/** Negative when `a` is the better main request. */
function compareMain(a: LinkedChangeRequest, b: LinkedChangeRequest) {
  const plain = Number(isPlain(a)) - Number(isPlain(b))
  if (plain !== 0) return plain
  const live = Number(isLive(b)) - Number(isLive(a))
  if (live !== 0) return live
  const source = SOURCE_RANK[a.source] - SOURCE_RANK[b.source]
  if (source !== 0) return source
  return b.linkedAt - a.linkedAt
}

/**
 * The link a sidebar row shows for its Session: any request with a provider before a plain link,
 * a live one before a merged or closed one, then by source (branch, then created by the Session, then linked by the person), then the newest.
 */
export function mainLinkedChangeRequest(links: readonly LinkedChangeRequest[]) {
  let main: LinkedChangeRequest | null = null
  for (const link of links) {
    if (main === null || compareMain(link, main) < 0) main = link
  }
  return main
}

/**
 * Whether the Session's agent works while checks run: one of its watches (until the checks finish
 * or until the request closes) follows a live request whose checks were running at the watch's last
 * read.
 */
export function isWorkingWhileChecksRun(links: readonly LinkedChangeRequest[]) {
  return links.some(
    (link) =>
      link.watch !== null &&
      (link.watch.until === 'checks' || link.watch.until === 'closed') &&
      link.watch.checksRunning &&
      isLive(link),
  )
}
