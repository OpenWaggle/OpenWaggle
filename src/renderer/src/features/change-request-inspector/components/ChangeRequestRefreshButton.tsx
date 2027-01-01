import { RefreshCw } from 'lucide-react'
import { REFRESH_ICON_SPIN_CLASS, useRefreshFeedback } from '@/shared/hooks/useRefreshFeedback'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { retryTime } from '../model/change-request-time'

/** Header refresh button for the Change request inspector, with minimum visible spin feedback. */
export function ChangeRequestRefreshButton({
  bound,
  isFetching,
  limitedUntil,
  site,
  onRefresh,
}: {
  readonly bound: boolean
  readonly isFetching: boolean
  readonly limitedUntil: number | null
  readonly site: string
  readonly onRefresh: () => void
}) {
  const { spinning, trigger } = useRefreshFeedback(isFetching)
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label="Refresh change request"
      aria-busy={isFetching}
      title={
        limitedUntil === null
          ? undefined
          : `${site} is limiting how often OpenWaggle reads. Refresh after ${retryTime(limitedUntil)}.`
      }
      disabled={!bound}
      // A rate limit can start while focus is here: `disabled` would drop focus to the page.
      aria-disabled={!bound || isFetching || limitedUntil !== null}
      className={limitedUntil === null ? undefined : 'cursor-not-allowed opacity-50'}
      onClick={() => {
        if (limitedUntil !== null || isFetching) return
        trigger()
        onRefresh()
      }}
    >
      <RefreshCw className={cn('size-4', spinning && REFRESH_ICON_SPIN_CLASS)} aria-hidden="true" />
    </Button>
  )
}
