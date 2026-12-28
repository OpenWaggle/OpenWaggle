import type { ChangeRequestPageRow } from '@shared/types/change-request-page'
import { changeRequestNumberText } from '@shared/utils/source-control-presentation'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { copyMark } from '../lib/pull-request-row-presentation'

/*
 * The control after a synced row's number that opens the request's other copy (ADR 0109): "+ SRC"
 * on a row that opens the GitHub copy, "+ GH" on one that opens the TanStack Source copy. It is a
 * button with a darker border than the plain host mark at the start of a row, which is no button.
 *
 * A row is one button, so the control cannot sit inside it. An invisible twin holds its place after
 * the number, inside the row's button and its accessible name's flow but hidden from it; the
 * control is the row's next sibling, so Tab reaches it after the row, and CSS anchor positioning
 * puts it over its twin.
 */

/** The anchor's name, scoped to each row by the row's `anchor-scope`. */
export const OTHER_COPY_ANCHOR_SCOPE = '[anchor-scope:--pr-other-copy]'

/** The control's shape, shared by the twin so the two are the same size. */
const SHAPE = 'shrink-0 rounded-sm border px-1 text-xs leading-3.5 font-medium'

/** Where the control goes: after the number, inside the row's button. */
export function OtherCopyPlace({ other }: { readonly other: ChangeRequestPageRow | undefined }) {
  const mark = other === undefined ? null : copyMark(other.repository.provider)
  if (mark === null) return null
  return (
    // Transparent, not `invisible`: Chromium hides a box anchored to a hidden anchor.
    <span aria-hidden="true" className={cn(SHAPE, 'opacity-0 [anchor-name:--pr-other-copy]')}>
      + {mark.mark}
    </span>
  )
}

/** The control itself, after the row's button. */
export function OtherCopyControl({
  other,
  open,
  tabbable,
  onOpen,
  onFocus,
}: {
  readonly other: ChangeRequestPageRow | undefined
  /** The other copy is the one the detail shows. */
  readonly open: boolean
  readonly tabbable: boolean
  readonly onOpen: (url: string) => void
  /** Focus on the control is its row's: the row becomes the tab stop and keeps focus on a fold. */
  readonly onFocus: () => void
}) {
  const mark = other === undefined ? null : copyMark(other.repository.provider)
  if (other === undefined || mark === null) return null
  const number = changeRequestNumberText(other.repository.provider, other.number)
  return (
    <Button
      variant="unstyled"
      data-pr-other-copy-of=""
      tabIndex={tabbable ? 0 : -1}
      aria-current={open ? 'true' : undefined}
      aria-label={`Open the ${mark.name} copy of ${other.repository.owner}/${other.repository.repository} ${number}`}
      title={`Also on ${mark.name}. Open that copy.`}
      onClick={() => onOpen(other.url)}
      onFocus={onFocus}
      className={cn(
        SHAPE,
        // Over its twin; the wider ::before makes it easier to hit than its 16px line. No z-index:
        // after the row's button in the document, it paints over the button's cover, and under the
        // sticky group heading (`z-10`) the rows scroll beneath.
        'absolute [position-anchor:--pr-other-copy] [position-area:center]',
        "before:absolute before:-inset-x-1.25 before:-inset-y-1.75 before:content-['']",
        'border-text-tertiary transition-colors hover:bg-bg hover:text-text-primary',
        open ? 'bg-bg text-text-primary' : 'text-text-secondary',
      )}
    >
      + {mark.mark}
    </Button>
  )
}
