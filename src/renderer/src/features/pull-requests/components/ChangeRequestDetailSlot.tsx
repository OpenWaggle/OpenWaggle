import { ArrowLeft, PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { Button } from '@/shared/ui/Button'

/** What the page hands the detail: the request, the way back, and the list's visibility (story 38). */
export interface ChangeRequestDetailSlotProps {
  readonly url: string
  readonly onClose: () => void
  readonly listHidden: boolean
  /** Hides or shows the list beside the detail; null on a narrow page, where it cannot sit beside. */
  readonly onToggleList: (() => void) | null
}

/**
 * Where the request's detail mounts (`ChangeRequestDetail`, from `@/features/change-request-detail`,
 * which joins at integration). Until then it holds the detail's place with the controls the page
 * owns, so the layout, Back and the list's visibility can be checked without it.
 */
export function ChangeRequestDetailSlot({
  url,
  onClose,
  listHidden,
  onToggleList,
}: ChangeRequestDetailSlotProps) {
  return (
    <div data-qa="change-request-detail-slot" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
        <Button
          variant="ghost"
          size="xs"
          leftIcon={<ArrowLeft className="size-3.5" />}
          onClick={onClose}
        >
          Back
        </Button>
        {onToggleList === null ? null : (
          <Button
            variant="ghost"
            size="icon-md"
            aria-label={listHidden ? 'Show the list' : 'Hide the list'}
            title={listHidden ? 'Show the list' : 'Hide the list'}
            onClick={onToggleList}
            className="size-7"
          >
            {listHidden ? (
              <PanelLeftOpen aria-hidden="true" className="size-3.5" />
            ) : (
              <PanelLeftClose aria-hidden="true" className="size-3.5" />
            )}
          </Button>
        )}
      </div>
      <p className="min-w-0 truncate p-4 text-xs text-text-tertiary" title={url}>
        {url}
      </p>
    </div>
  )
}
