import type { ReactNode } from 'react'
import { cn } from '@/shared/lib/cn'
import { DockedCardActions, type DockedCardLayout } from '@/shared/ui/DockedCardActions'

/**
 * A question's field above its buttons. Outside the dock (`layout` left out) they are one block.
 * Docked, they are the card's own children in every chat, so a chat that turns small does not
 * remount the field and drop what is typed in it. In a small chat (`layout.pinned`) the buttons go
 * last, after any error, and stay pinned at the dock's bottom while the title and field scroll
 * above them.
 */
export function InteractionControlsLayout({
  field,
  actions,
  layout,
}: {
  readonly field: ReactNode
  readonly actions: ReactNode
  readonly layout?: DockedCardLayout
}) {
  if (layout === undefined) {
    return (
      <div className="grid min-w-0 grid-cols-1 gap-2">
        {field}
        <div className="flex flex-wrap gap-2">{actions}</div>
      </div>
    )
  }
  return (
    <>
      {field === null ? null : <div className="mt-2 grid min-w-0 grid-cols-1">{field}</div>}
      <DockedCardActions
        className={cn('gap-2', layout.pinned && 'order-last', 'mt-2')}
        layout={layout}
      >
        {actions}
      </DockedCardActions>
    </>
  )
}
