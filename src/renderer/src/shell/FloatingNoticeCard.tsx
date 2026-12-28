import { X } from 'lucide-react'
import {
  type FocusEvent,
  type ReactNode,
  type Ref,
  type RefObject,
  useLayoutEffect,
  useRef,
} from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'

const CLOSE_ICON_STROKE_WIDTH = 2.25

/** Opaque tints, as a toast's are, so what lies under the card does not read through. */
const TONES = {
  warning:
    'border-warning/40 bg-[color-mix(in_oklab,var(--color-bg-tertiary)_90%,var(--color-warning)_10%)] text-text-secondary',
  error:
    'border-error/40 bg-[color-mix(in_oklab,var(--color-bg-tertiary)_90%,var(--color-error)_10%)] text-error-text',
  success:
    'border-success/40 bg-[color-mix(in_oklab,var(--color-bg-tertiary)_90%,var(--color-success)_10%)] text-text-secondary',
} as const

interface FloatingNoticeClose {
  readonly onClose: () => void
  readonly label: string
  readonly ref: Ref<HTMLButtonElement>
}

interface FloatingNoticeCardProps {
  readonly label: string
  readonly tone: keyof typeof TONES
  readonly icon: ReactNode
  readonly children: ReactNode
  /** The card's one action, at its bottom right. */
  readonly action?: ReactNode
  /** Without it the card cannot be closed. */
  readonly close?: Pick<FloatingNoticeClose, 'onClose'> & Partial<FloatingNoticeClose>
  /** The id of what went wrong, when the card says so. */
  readonly describedBy?: string | null
  /** Makes the card focusable from code, for a notice that keeps focus when its action goes. */
  readonly focusRef?: RefObject<HTMLElement | null>
}

/**
 * Gives focus back to where it came from when the card goes with focus inside: closed, or gone by
 * itself. Removing the focused button would drop focus to the document. When that control has gone
 * too, the browser goes on from the card's place.
 */
function useFocusReturn(cardRef: RefObject<HTMLElement | null>) {
  const cameFrom = useRef<HTMLElement | null>(null)

  useLayoutEffect(() => {
    const card = cardRef.current
    return () => {
      if (card?.contains(document.activeElement)) cameFrom.current?.focus({ preventScroll: true })
    }
  }, [cardRef])

  const outside = ({ currentTarget, relatedTarget }: FocusEvent<HTMLElement>) =>
    relatedTarget instanceof HTMLElement && !currentTarget.contains(relatedTarget)
      ? relatedTarget
      : null
  return {
    // No origin is known when the window gets focus back, or when code moves it within the card.
    onFocus: (event: FocusEvent<HTMLElement>) => {
      cameFrom.current = outside(event) ?? cameFrom.current
    },
    // The person went on to another control, so where they came from before is over.
    onBlur: (event: FocusEvent<HTMLElement>) => {
      if (outside(event)) cameFrom.current = null
    },
  }
}

/**
 * A notice of the whole app, in the column of `FloatingNotices`: it lies over the app and takes no
 * room in the layout. Its margin clears the right panel's rail, and `globals.css` caps its width.
 */
export function FloatingNoticeCard({
  label,
  tone,
  icon,
  children,
  action,
  close,
  describedBy,
  focusRef,
}: FloatingNoticeCardProps) {
  const ownRef = useRef<HTMLElement>(null)
  const cardRef = focusRef ?? ownRef
  const focusTracking = useFocusReturn(cardRef)
  return (
    <section
      ref={cardRef}
      {...focusTracking}
      tabIndex={focusRef ? -1 : undefined}
      aria-label={label}
      aria-describedby={describedBy ?? undefined}
      data-floating-notice=""
      className={cn(
        'pointer-events-auto relative mr-9 w-full rounded-lg border px-3.5 py-3 text-sm shadow-xl animate-in fade-in slide-in-from-right-4 duration-300 motion-reduce:animate-none',
        TONES[tone],
      )}
    >
      <div className="flex items-start gap-2">
        {icon}
        <div className="min-w-0 flex-1 space-y-1.5 pr-2">{children}</div>
      </div>
      {action ? <div className="mt-2.5 flex justify-end">{action}</div> : null}
      {/* Last, so a keyboard and a screen reader reach the message and its action first. */}
      {close ? (
        <div className="absolute -right-2 -top-2 z-10">
          <Button
            {...(close.ref ? { ref: close.ref } : {})}
            variant="unstyled"
            type="button"
            aria-label={close.label ?? 'Dismiss notification'}
            title={close.label ?? 'Dismiss notification'}
            onClick={close.onClose}
            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full border border-border-light bg-bg-tertiary text-text-tertiary shadow-sm transition-colors hover:bg-bg-hover hover:text-text-primary"
          >
            <X aria-hidden="true" className="size-3" strokeWidth={CLOSE_ICON_STROKE_WIDTH} />
          </Button>
        </div>
      ) : null}
    </section>
  )
}
