import {
  linkedChangeRequestIdentityFromUrl,
  linkedChangeRequestKey,
} from '@shared/utils/change-request-url'
import { useChangeRequestLinkedSessions } from '@/queries/change-request-linked-sessions'

function keyOf(url: string) {
  const identity = linkedChangeRequestIdentityFromUrl(url)
  return identity === null ? null : linkedChangeRequestKey(identity)
}

/**
 * The Sessions that link each shown row (story 37), archived ones left out: one read for the rows
 * of one group or host page, at most 100 requests (a host page holds 50). Until it answers a row
 * shows none.
 */
export function useRowsLinkedSessions(urls: readonly string[]) {
  const keys = [...new Set(urls.flatMap((url) => keyOf(url) ?? []))]
  const linked = useChangeRequestLinkedSessions(keys)
  return (url: string) => {
    const key = keyOf(url)
    return key === null ? [] : linked.sessionsOf(key).filter((session) => !session.archived)
  }
}
