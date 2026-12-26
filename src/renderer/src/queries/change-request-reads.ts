import type {
  ChangeRequestFailure,
  ChangeRequestOutcome,
} from '@shared/types/change-request-driver'
import type { ChangeRequestSectionRequest } from '@shared/types/change-request-page'
import type { ChangeRequestSectionRead } from '@shared/types/linked-change-request'
import { queryOptions, skipToken, useQuery } from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { heldCheckRows, useCheckRerunReads } from './change-request-check-reruns'
import { freshReadArguments } from './change-request-refresh'
import { useLinkedChangeRequestEvents } from './linked-change-request-events'
import { changeRequestQueryKeys } from './linked-change-request-keys'

/*
 * One change request's checks and conversation, read by its canonical URL through the Host's
 * change-request service, which shares its cache and the host's rate-limit budget with the agent.
 * Neither read pages: a driver reads what its host gives in one answer and says `truncated` when
 * the host holds more. They are read again when the Host reports a change of a Session whose
 * cached links include the URL, and after the service's cache lifetime once a screen asks again.
 */

/** How long a read stays fresh in the window; the Host's service caches it for 10 s as well. */
export const CHANGE_REQUEST_READ_STALE_MS = 10_000

/** A failure the window makes itself, in the contract's shape. */
function windowFailure(message: string) {
  const failure: ChangeRequestFailure = { ok: false, code: 'unknown', message }
  return failure
}

/**
 * One section's outcome, taken from the Host's answer by `pick`. A call that never reached the
 * Host (an older Host, a lost connection) answers as a failure too, so a screen shows one shape.
 */
async function readSection<T>(
  url: string,
  section: ChangeRequestSectionRequest,
  pick: (read: ChangeRequestSectionRead) => ChangeRequestOutcome<T> | null,
) {
  try {
    const outcome: ChangeRequestOutcome<T> =
      pick(await api.readChangeRequest({ url }, section, ...freshReadArguments(url))) ??
      windowFailure('The Session Host answered with another part of the change request.')
    return outcome
  } catch (error) {
    const outcome: ChangeRequestOutcome<T> = windowFailure(
      ipcFailureMessage(error, 'Could not read this change request.'),
    )
    return outcome
  }
}

const pickChecks = (read: ChangeRequestSectionRead) =>
  read.section === 'checks' ? read.outcome : null
const pickConversation = (read: ChangeRequestSectionRead) =>
  read.section === 'conversation' ? read.outcome : null

/** `url` null reads nothing. */
export function changeRequestChecksQueryOptions(url: string | null) {
  return queryOptions({
    queryKey: changeRequestQueryKeys.changeRequestChecks(url ?? ''),
    queryFn:
      url === null
        ? skipToken
        : async () => heldCheckRows(url, await readSection(url, 'checks', pickChecks)),
    staleTime: CHANGE_REQUEST_READ_STALE_MS,
  })
}

/** `url` null reads nothing. */
export function changeRequestConversationQueryOptions(url: string | null) {
  return queryOptions({
    queryKey: changeRequestQueryKeys.changeRequestConversation(url ?? ''),
    queryFn: url === null ? skipToken : () => readSection(url, 'conversation', pickConversation),
    staleTime: CHANGE_REQUEST_READ_STALE_MS,
  })
}

/**
 * The request's checks on its head, or why they could not be read: `outcome` is null while the
 * first read runs, then `{ ok: true, value }` or a failure with a `code` (`not-authenticated`,
 * `not-found`, `rate-limited` with `retryAt`, `unsupported`, ...) and a `message` to show.
 * `readAt` is when the shown outcome arrived, in epoch milliseconds. Read again about 5 s and 15 s
 * after a re-run of them, like the page's detail.
 */
export function useChangeRequestChecks(url: string | null) {
  useLinkedChangeRequestEvents()
  useCheckRerunReads(url)
  const query = useQuery(changeRequestChecksQueryOptions(url))
  return { outcome: query.data ?? null, refreshing: query.isFetching, readAt: query.dataUpdatedAt }
}

/** The request's conversation, review threads and timeline, read like its checks. */
export function useChangeRequestConversation(url: string | null) {
  useLinkedChangeRequestEvents()
  const query = useQuery(changeRequestConversationQueryOptions(url))
  return { outcome: query.data ?? null, refreshing: query.isFetching, readAt: query.dataUpdatedAt }
}
