import type { LinkedChangeRequestGlyph } from '@shared/types/linked-change-request'
import type { SessionSummary } from '@shared/types/session'
import { findChangeRequestSearchMatch } from '@shared/utils/change-request-search-match'

/*
 * How well a Session's title matches a Sidebar search query (ADR 0093, decision 11), best first:
 * the title starts with the query, a word in the title starts with it, the title contains it, or
 * the title does not hold it at all, because only the project's name or a linked request's title
 * matched. A query that names one of the Session's linked requests by its number (`#123`) ranks
 * the Session above them all (#702).
 */
const REQUEST_NAMED = -1
const TITLE_STARTS = 0
const WORD_STARTS = 1
const TITLE_CONTAINS = 2
const PROJECT_ONLY = 3

/** A letter or digit continues a word; anything else, a space, a dash or a slash, ends one. */
const WORD_CHARACTER = /[\p{L}\p{N}]/u

/** The query as both the field and the Host compare it: trimmed and lower-cased. */
export function normalizeSidebarSearchQuery(query: string) {
  return query.trim().toLowerCase()
}

/**
 * The tier of one title for a query already normalized by `normalizeSidebarSearchQuery`.
 *
 * Every candidate the list ranks already matched by its title, its project's name or a linked
 * request, so a title without the query means one of the others matched. An empty query puts every Session in the first
 * tier, which leaves the order to recency.
 */
export function sidebarSearchMatchTier(title: string, query: string) {
  if (query === '') return TITLE_STARTS
  const folded = title.toLowerCase()
  let index = folded.indexOf(query)
  if (index === -1) return PROJECT_ONLY
  if (index === 0) return TITLE_STARTS
  while (index !== -1) {
    if (!WORD_CHARACTER.test(folded.charAt(index - 1))) return WORD_STARTS
    index = folded.indexOf(query, index + 1)
  }
  return TITLE_CONTAINS
}

function sessionTier(
  session: SessionSummary,
  query: string,
  requestsOf: (session: SessionSummary) => readonly LinkedChangeRequestGlyph[],
) {
  if (query !== '' && findChangeRequestSearchMatch(requestsOf(session), query)?.kind === 'number') {
    return REQUEST_NAMED
  }
  return sidebarSearchMatchTier(session.title, query)
}

/** Best match first, then the most recently updated. Returns a new array. */
export function rankSidebarSearchResults(
  sessions: readonly SessionSummary[],
  query: string,
  requestsOf: (session: SessionSummary) => readonly LinkedChangeRequestGlyph[] = () => [],
) {
  return sessions
    .map((session) => ({ session, tier: sessionTier(session, query, requestsOf) }))
    .sort(
      (left, right) => left.tier - right.tier || right.session.updatedAt - left.session.updatedAt,
    )
    .map(({ session }) => session)
}

/**
 * The list's order once a later page lands: rows already shown keep their places, and the rows
 * new to the list follow them in the order `ranked` gives them.
 *
 * Re-ranking the whole list when a Host page arrives would move rows under the person's pointer
 * and under the keyboard highlight. A shown row that no longer matches, archived or renamed away,
 * leaves the list; nothing else moves.
 */
export function keepShownSearchOrder(
  shownIds: readonly string[],
  ranked: readonly SessionSummary[],
) {
  const byId = new Map(ranked.map((session) => [String(session.id), session]))
  const kept = shownIds.flatMap((id) => {
    const session = byId.get(id)
    return session === undefined ? [] : [session]
  })
  const shown = new Set(shownIds)
  return [...kept, ...ranked.filter((session) => !shown.has(String(session.id)))]
}
