import { lazy, Suspense } from 'react'

/** What the page hands the detail: the request, the way back, and the list's visibility (story 38). */
export interface ChangeRequestDetailSlotProps {
  readonly url: string
  readonly onClose: () => void
  readonly listHidden: boolean
  /** Hides or shows the list beside the detail; null on a narrow page, where it cannot sit beside. */
  readonly onToggleList: (() => void) | null
}

const ChangeRequestDetail = lazy(() =>
  import('@/features/change-request-detail').then((module) => ({
    default: module.ChangeRequestDetail,
  })),
)

/**
 * Where the request's detail mounts. The detail is a chunk of its own, loaded when a request is
 * first opened, so the list paints without the diff and conversation code.
 */
export function ChangeRequestDetailSlot(props: ChangeRequestDetailSlotProps) {
  return (
    <div data-qa="change-request-detail-slot" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <Suspense fallback={null}>
        <ChangeRequestDetail {...props} />
      </Suspense>
    </div>
  )
}
