import { lazy, Suspense } from 'react'
import type { SyncedCopies } from '../lib/pull-request-synced-rows'
import { PullRequestCopySwitch } from './PullRequestCopySwitch'

/** What the page hands the detail: the request, the way back, and the list's visibility (story 38). */
export interface ChangeRequestDetailSlotProps {
  readonly url: string
  readonly onClose: () => void
  readonly listHidden: boolean
  /** Hides or shows the list beside the detail; null on a narrow page, where it cannot sit beside. */
  readonly onToggleList: (() => void) | null
  /** The request's two copies when it is synced between GitHub and TanStack Source. */
  readonly copies: SyncedCopies | undefined
  /** Opens the request's other copy, on the same tab. */
  readonly onOpenCopy: (url: string) => void
}

/** Shared loader for the detail chunk, reused by both `lazy()` and row hover/focus prefetch. */
export const preloadChangeRequestDetail = () => import('@/features/change-request-detail')

const ChangeRequestDetail = lazy(() =>
  preloadChangeRequestDetail().then((module) => ({
    default: module.ChangeRequestDetail,
  })),
)

/**
 * Where the request's detail mounts. The detail is a chunk of its own, loaded when a request is
 * first opened, so the list paints without the diff and conversation code.
 */
export function ChangeRequestDetailSlot({
  copies,
  onOpenCopy,
  ...props
}: ChangeRequestDetailSlotProps) {
  return (
    <div data-qa="change-request-detail-slot" className="flex min-h-0 min-w-0 flex-1 flex-col">
      {/* Outside the detail, so it shows while a copy is read or fails, and keeps its focus. */}
      {copies === undefined ? null : (
        <PullRequestCopySwitch copies={copies} shown={props.url} onOpen={onOpenCopy} />
      )}
      <Suspense fallback={null}>
        <ChangeRequestDetail {...props} />
      </Suspense>
    </div>
  )
}
