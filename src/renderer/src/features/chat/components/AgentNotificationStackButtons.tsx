import type { MouseEvent, Ref } from 'react'
import { Button } from '@/shared/ui/Button'

/** In a small chat, the end of the card's last row: brings the next notice to the front. */
export function NextNoticeButton({
  buttonRef,
  count,
  onClick,
}: {
  readonly buttonRef: Ref<HTMLButtonElement>
  readonly count: number
  readonly onClick: (event: MouseEvent<HTMLButtonElement>) => void
}) {
  return (
    <Button
      ref={buttonRef}
      className="h-auto shrink-0 px-0 py-0.5 text-xs text-text-muted hover:text-text-secondary"
      onClick={onClick}
      size="none"
      title="Show the next notice"
      variant="unstyled"
    >
      {`${String(count)} more behind`}
    </Button>
  )
}

/**
 * A button, not inert text: with four or more notices a keyboard-only user could see that more
 * existed and had no way to reach them except dismissing the front ones one at a time. Errors
 * persist, so errors are exactly what queues up here. Its row takes no clicks, only the button
 * does: the row spans the stack, over the transcript.
 */
export function MoreNoticesRow({
  count,
  expanded,
  onToggle,
}: {
  readonly count: number
  readonly expanded: boolean
  readonly onToggle: () => void
}) {
  return (
    <div className="pointer-events-none pr-1 text-right">
      <Button
        aria-expanded={expanded}
        className="pointer-events-auto h-auto px-1 py-0 text-xs text-text-muted"
        onClick={onToggle}
        size="xs"
        variant="ghost"
      >
        {expanded ? 'Show fewer notices' : `${String(count)} more behind`}
      </Button>
    </div>
  )
}
