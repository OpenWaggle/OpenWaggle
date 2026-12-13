import type { FocusEvent, ReactNode } from 'react'
import { useChatSurfaceSize } from '@/shared/hooks/useChatSurfaceSize'
import type { DockedCardFold } from '@/shared/hooks/useDockedCardFold'
import { cn } from '@/shared/lib/cn'
import {
  DOCKED_ACTIONS_ATTRIBUTE,
  DOCKED_HEADER_ATTRIBUTE,
  focusedByKeyboard,
  revealInDock,
} from '@/shared/lib/docked-card-reveal'
import { DockedFoldToggle, type DockedFoldToggleProps } from './DockedCardLine'

/** How an opened docked card lays out its decisions in the chat it is in. */
export interface DockedCardLayout {
  /**
   * The decisions come last in the card, pinned to the dock's bottom: in a small chat, where the
   * dock scrolls and the card's body scrolls above them, and wherever the card has a fold toggle,
   * which then sits at the card's bottom where the line's toggle was.
   */
  readonly pinned: boolean
  /** In a short chat the decisions end with the fold toggle, where the line's toggle was. */
  readonly toggle: DockedFoldToggleProps | null
  /**
   * For the card's root: focus entering the card keeps it open at any size, and what takes focus
   * shows above the pinned decisions.
   */
  readonly onFocus: (event: FocusEvent<HTMLElement>) => void
}

/** The layout of an opened card that folds with `fold`, its toggle named by `labels`. */
export function useDockedCardLayout(
  fold: DockedCardFold,
  labels: Pick<DockedFoldToggleProps, 'showLabel' | 'hideLabel' | 'iconOnly'>,
) {
  const { narrow, short } = useChatSurfaceSize()
  const layout: DockedCardLayout = {
    pinned: narrow || short || fold.foldable,
    toggle: fold.foldable ? { expanded: true, ...labels, onToggle: fold.fold } : null,
    onFocus: (event) => {
      fold.keepOpen()
      if ((narrow || short) && focusedByKeyboard(event.target)) {
        revealInDock(event.currentTarget, event.target)
      }
    },
  }
  return layout
}

/**
 * A docked card's heading: what the card is. Pinned, it stays at the dock's top, opaque over the
 * body that scrolls under it, so an opened card always shows what it is and its decisions together.
 * `className` gives its ground when the card's is not the chat's.
 */
export function DockedCardHeader({
  layout,
  className,
  children,
}: {
  readonly layout: DockedCardLayout
  readonly className?: string
  readonly children: ReactNode
}) {
  return (
    <div
      className={cn(layout.pinned && 'sticky top-0 z-10 bg-bg', className)}
      {...{ [DOCKED_HEADER_ATTRIBUTE]: '' }}
    >
      {children}
    </div>
  )
}

/**
 * A docked card's row of decisions (`docs/specs/session-pop-out.md`, "The chat surface at small
 * sizes"). Pinned, it is opaque over the body that scrolls under it. With a toggle, the toggle
 * ends the row, as wide as the line's and at the card's bottom right, so it covers the point where
 * the line's toggle was. It takes no taller line than its row's, which a short dock needs.
 */
export function DockedCardActions({
  layout,
  className,
  children,
}: {
  readonly layout: DockedCardLayout
  readonly className?: string
  readonly children: ReactNode
}) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-center',
        // Pinned on the dock's bottom edge, or on the folded queue's line pinned there, either of
        // which clips what passes it: with touch it keeps room under its buttons for their 40px
        // hit areas.
        layout.pinned && 'sticky bottom-0 z-10 bg-bg pointer-coarse:pb-touch-edge',
        className,
      )}
      // Pinned, `globals.css` gives it its card's end.
      {...{ [DOCKED_ACTIONS_ATTRIBUTE]: layout.pinned ? 'pinned' : '' }}
    >
      {children}
      {layout.toggle === null ? null : (
        <span className="ml-auto flex shrink-0 items-center">
          <DockedFoldToggle {...layout.toggle} />
        </span>
      )}
    </div>
  )
}
