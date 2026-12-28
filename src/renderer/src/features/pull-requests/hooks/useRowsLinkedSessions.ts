import type { ChangeRequestLinkedSession } from '@shared/types/change-request-linked-sessions'
import {
  linkedChangeRequestIdentityFromUrl,
  linkedChangeRequestKey,
} from '@shared/utils/change-request-url'
import { useChangeRequestLinkedSessions } from '@/queries/change-request-linked-sessions'
import {
  linkedSessionUrls,
  type PullRequestRowData,
  rowUrls,
} from '../lib/pull-request-synced-rows'

function keyOf(url: string) {
  const identity = linkedChangeRequestIdentityFromUrl(url)
  return identity === null ? null : linkedChangeRequestKey(identity)
}

/**
 * The Sessions that link each shown row (story 37), archived ones left out: one read for the rows
 * of one group or host page, at most 100 addresses (a host page holds 50 rows), the rows' own
 * copies before their other copies. A joined row's second address counts toward the 100, so past
 * them a row shows only its own copy's Sessions. Until it answers a row shows none. A Session that
 * links either copy of a synced request links its row, once, and watches it when it watches either
 * copy.
 */
export function useRowsLinkedSessions(rows: readonly PullRequestRowData[]) {
  const keys = [...new Set(linkedSessionUrls(rows).flatMap((url) => keyOf(url) ?? []))]
  const linked = useChangeRequestLinkedSessions(keys)
  return (row: PullRequestRowData) => {
    const sessions = new Map<string, ChangeRequestLinkedSession>()
    for (const url of rowUrls(row)) {
      const key = keyOf(url)
      for (const session of key === null ? [] : linked.sessionsOf(key)) {
        if (session.archived) continue
        const known = sessions.get(session.sessionId)
        sessions.set(
          session.sessionId,
          known === undefined
            ? session
            : { ...known, watching: known.watching || session.watching },
        )
      }
    }
    return [...sessions.values()]
  }
}
