import {
  type ChangeRequestLinkedSession,
  MAX_LINKED_SESSION_KEYS,
} from '@shared/types/change-request-linked-sessions'
import { queryOptions, skipToken, useQuery } from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'
import { useChangeRequestPageEvents } from './change-request-page-events'
import { changeRequestPageKeys } from './change-request-page-keys'

/*
 * The Sessions that link each of the Pull requests page's rows (story 37), and the detail's
 * "Open Session" and "Open in Changes". Read again when a Session's links or watches change, when
 * a Session they show gets its worktree (`onRequestBranch` can then turn true), and on Refresh.
 */

const NO_SESSIONS: readonly ChangeRequestLinkedSession[] = []

/**
 * Up to 100 request keys (`linkedChangeRequestKey`) → `sessionsOf(key)`: the Sessions that link
 * that request (`ChangeRequestLinkedSession`: id, title, project path, `watching`, `archived`,
 * `onRequestBranch` for "Open in Changes"),
 * newest link first; none while the first read runs. More than 100 keys reads the first 100.
 */
export function useChangeRequestLinkedSessions(keys: readonly string[]) {
  useChangeRequestPageEvents()
  const asked = keys.slice(0, MAX_LINKED_SESSION_KEYS)
  const read = useQuery(
    queryOptions({
      queryKey: changeRequestPageKeys.linkedSessions(asked),
      queryFn: asked.length === 0 ? skipToken : () => api.readChangeRequestLinkedSessions(asked),
    }),
  )
  const byKey = new Map(read.data?.requests.map((request) => [request.key, request.sessions]))
  return {
    sessionsOf: (key: string) => byKey.get(key) ?? NO_SESSIONS,
    loaded: read.data !== undefined,
    error: read.error,
  }
}
