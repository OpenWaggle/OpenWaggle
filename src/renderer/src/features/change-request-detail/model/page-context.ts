import {
  linkedChangeRequestIdentityFromUrl,
  linkedChangeRequestKey,
} from '@shared/utils/change-request-url'
import type { QueryClient } from '@tanstack/react-query'
import type { InspectorContext } from '@/features/change-request-inspector/components'
import { invalidateChangedChangeRequests } from '@/queries/change-request-page-events'

/** The context the inspector's tab bodies take, for a page that no Session owns. */
export function pageContext(
  provider: InspectorContext['provider'],
  onRecheck: () => Promise<void> | void,
) {
  const context: InspectorContext = {
    // No owner: links open in the browser the person set for web links.
    ownerKey: '',
    provider,
    terminal: null,
    onRecheck,
    relativeTimes: true,
  }
  return context
}

/** Reads every part of one request again, and the lists and the figure that show it. */
export function readRequestAgain(queryClient: QueryClient, url: string) {
  const identity = linkedChangeRequestIdentityFromUrl(url)
  if (identity === null) return Promise.resolve()
  return invalidateChangedChangeRequests(queryClient, [linkedChangeRequestKey(identity)]).then(
    () => undefined,
  )
}
