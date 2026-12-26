import type { ChangeRequestFailure } from '@shared/types/change-request-driver'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import { linkedChangeRequestIdentityFromUrl } from '@shared/utils/change-request-url'
import { useQueryClient } from '@tanstack/react-query'
import { X } from 'lucide-react'
import {
  ChangeRequestReadFailure,
  requestNoun,
} from '@/features/change-request-inspector/components'
import { useChangeRequestDetail } from '@/queries/change-request-page-sections'
import { useNow } from '@/shared/hooks/useNow'
import { Button } from '@/shared/ui/Button'
import { pageContext, readRequestAgain } from '../model/page-context'
import { LoadedDetail } from './LoadedDetail'

/*
 * The Pull requests page's detail of one request (issue #702, stories 39 to 43 and 45): its
 * header and the Conversation, Code, Checks and Commits tabs. The page owns the layout around
 * it, the list and the way back; this view fills the place it is given. Nothing here is bound
 * to a Session: links open in the person's browser, and a request of a repository that is no
 * project here reads in full.
 */

export interface ChangeRequestDetailProps {
  /** The request's canonical web address. */
  readonly url: string
  readonly onClose: () => void
  /** The page's list is hidden (story 38); the Code tab's control shows or hides it. */
  readonly listHidden: boolean
  /**
   * Shows or hides the page's list. Null where the list cannot sit beside the detail (a narrow
   * page), so the Code tab offers no such control; "Back to the list" goes back.
   */
  readonly onToggleList: (() => void) | null
}

/** The header's and the tabs' places, at their final size, while the first read runs. */
function DetailSkeleton() {
  return (
    <div aria-busy="true" className="flex min-h-0 flex-1 flex-col">
      <output aria-live="polite" className="sr-only">
        Reading the request…
      </output>
      <div className="shrink-0 space-y-2.5 border-b border-border px-4 pt-3.5 pb-3">
        <div className="h-5 w-3/4 animate-pulse rounded bg-bg-hover" />
        <div className="h-4 w-1/2 animate-pulse rounded bg-bg-hover" />
        <div className="h-4 w-1/3 animate-pulse rounded bg-bg-hover" />
        <div className="h-7 w-24 animate-pulse rounded-md bg-bg-hover" />
      </div>
      <div className="h-9 shrink-0 border-b border-border" />
    </div>
  )
}

function DetailFailure({
  url,
  failure,
  readAt,
  onClose,
}: {
  readonly url: string
  readonly failure: ChangeRequestFailure
  readonly readAt: number
  readonly onClose: () => void
}) {
  const queryClient = useQueryClient()
  const now = useNow()
  const recheck = () => readRequestAgain(queryClient, url)
  const provider = providerOf(url)
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-12 shrink-0 items-center justify-end border-b border-border px-3">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Back to the list"
          title="Back to the list"
          onClick={onClose}
        >
          <X className="size-4" aria-hidden="true" />
        </Button>
      </div>
      <ChangeRequestReadFailure
        failure={failure}
        subject="details"
        url={url}
        context={pageContext(provider, recheck)}
        readAt={readAt}
        now={now}
        onRetry={() => void recheck()}
      />
    </div>
  )
}

function DetailBody(props: ChangeRequestDetailProps) {
  const { outcome, readAt } = useChangeRequestDetail(props.url)
  if (outcome === null) return <DetailSkeleton />
  if (!outcome.ok) {
    return (
      <DetailFailure url={props.url} failure={outcome} readAt={readAt} onClose={props.onClose} />
    )
  }
  const page: ChangeRequestPageDetail = outcome.value
  return <LoadedDetail {...props} page={page} />
}

/** The request's provider as the inspector's words know it, from its address. */
function providerOf(url: string) {
  const provider = linkedChangeRequestIdentityFromUrl(url)?.provider ?? null
  return provider === 'github' || provider === 'gitlab' ? provider : null
}

export function ChangeRequestDetail(props: ChangeRequestDetailProps) {
  const noun = requestNoun(providerOf(props.url))
  return (
    <section
      aria-label={`${noun.charAt(0).toUpperCase()}${noun.slice(1)}`}
      className="@container flex size-full min-h-0 min-w-0 flex-col bg-bg"
    >
      {/* Another request starts afresh: its tabs mount again and read their own data. */}
      <DetailBody key={props.url} {...props} />
    </section>
  )
}
