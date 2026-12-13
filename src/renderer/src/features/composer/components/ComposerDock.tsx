import type { ReactNode, Ref } from 'react'
import { cn } from '@/shared/lib/cn'
import { DOCKED_BOTTOM_LINE_ATTRIBUTE } from '@/shared/lib/dock-room'
import { DOCKED_FOLDED_ATTRIBUTE } from '@/shared/lib/docked-card-reveal'

interface ComposerDockProps {
  readonly children: ReactNode
  readonly className?: string
  readonly ref?: Ref<HTMLDivElement>
  /** Its card is folded to its line, which is not an opened card the dock shows first. */
  readonly folded?: boolean
  /**
   * Folded to its line in a small chat: it stays at the dock's bottom, on the composer, while an
   * opened card above it scrolls, where the dock has room for both (`useRoomToPinLine`).
   * `globals.css` pins the opened card's decisions above it. Pinned, it spans the dock, so what
   * scrolls under it does not show at its sides.
   */
  readonly pinnedAtBottom?: boolean
  /**
   * Folded to its line under the dock's other cards in a small chat, pinned or not: the line a
   * notice gives way to before it scrolls (`noticeRoom`).
   */
  readonly bottomLine?: boolean
}

/**
 * Inset chrome that docks into the composer's rounded shoulders.
 *
 * Queued turns and the session context use this same shell so neither becomes a
 * second full-width header above the prompt. Width belongs to the child, while
 * this shell keeps both uses aligned to the same composer inset.
 */
export function ComposerDock({
  children,
  className,
  ref,
  folded = false,
  pinnedAtBottom = false,
  bottomLine = false,
}: ComposerDockProps) {
  return (
    <div
      ref={ref}
      className={cn(
        'mx-3.5 -mb-px min-w-0',
        pinnedAtBottom &&
          'chat-small:sticky chat-small:bottom-0 chat-small:z-20 chat-small:mx-0 chat-small:bg-bg chat-small:px-3.5',
      )}
      {...(folded ? { [DOCKED_FOLDED_ATTRIBUTE]: '' } : {})}
      {...(pinnedAtBottom ? { 'data-docked-pinned-bottom': '' } : {})}
      {...(bottomLine ? { [DOCKED_BOTTOM_LINE_ATTRIBUTE]: '' } : {})}
    >
      <div
        className={cn(
          'rounded-t-xl border-x border-t border-border-light bg-bg-secondary',
          className,
        )}
      >
        {children}
      </div>
    </div>
  )
}
