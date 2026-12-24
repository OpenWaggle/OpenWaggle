import type { SessionId } from '@shared/types/brand'
import { RepositoryPath } from '@shared/types/brand'
import { parseChangeRequestUrl } from '@shared/utils/change-request-url'
import type { ChangeRequestListResult } from '@shared/types/git'
import { queryOptions, type UseQueryResult, useQuery } from '@tanstack/react-query'
import { useSessionLinkedChangeRequests } from '@/queries/linked-change-requests'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { changeRequestMentionItems } from '../lib/change-request-mention-items'

/** Typing `#` again within this reads the list it read before. */
const MENTION_LIST_STALE_MS = 30_000

/** The project's open requests, as the Session context row reads them (`git:change-request:list`). */
function changeRequestMentionListQueryOptions(projectPath: string, read: boolean) {
  return queryOptions({
    queryKey: ['composer', 'change-request-mentions', projectPath],
    queryFn: () => api.listChangeRequests(RepositoryPath(projectPath)),
    staleTime: MENTION_LIST_STALE_MS,
    enabled: read,
  })
}

/** Where the `#` list stands; `message` is the Host's own words for a failure. */
export type ChangeRequestMentionsStatus =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready' }
  | { readonly kind: 'not-connected'; readonly message: string }
  | { readonly kind: 'failed'; readonly message: string }

const LOADING: ChangeRequestMentionsStatus = { kind: 'loading' }
const READY: ChangeRequestMentionsStatus = { kind: 'ready' }

function failed(message: string, signedOut: boolean) {
  const status: ChangeRequestMentionsStatus = {
    kind: signedOut ? 'not-connected' : 'failed',
    message,
  }
  return status
}

function statusOf(list: UseQueryResult<ChangeRequestListResult>) {
  if (list.isPending) return LOADING
  if (list.isError) {
    return failed(ipcFailureMessage(list.error, 'Could not list the open requests.'), false)
  }
  if (list.data.ok) return READY
  const { code, message } = list.data
  return failed(message, code === 'not-authenticated' || code === 'cli-missing')
}

/**
 * What `#` offers: the Session's linked requests, then the project's open ones. Nothing new is
 * read for it: the list is the one the Session context row reads, and the links are the Session's.
 * The host's list is read only once `read` says so; until then it is `loading`.
 */
export function useChangeRequestMentions(
  projectPath: string,
  sessionId: SessionId | null,
  read: boolean,
) {
  const list = useQuery(changeRequestMentionListQueryOptions(projectPath, read))
  const linked = useSessionLinkedChangeRequests(sessionId)
  const listed = list.data?.ok === true ? list.data.changeRequests : []
  const items = changeRequestMentionItems(linked.requests, listed)
  const status = statusOf(list)
  // GitLab's requests are merge requests; the first one listed says which host this is.
  const provider = items
    .map((item) => parseChangeRequestUrl(item.url)?.provider ?? null)
    .find((found) => found !== null)
  return { items, status, provider: provider ?? null }
}
