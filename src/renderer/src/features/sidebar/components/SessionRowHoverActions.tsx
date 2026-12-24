import { cn } from '@/shared/lib/cn'

/**
 * Hover actions, positioned over line one's right edge rather than in the row's flow.
 *
 * Purely additive by design: in flow they displaced the timestamp and shifted the row's
 * content sideways as the pointer arrived. The gradient keeps the title readable where it
 * passes underneath. Only the buttons take the pointer: the gradient's lead-in lies over the row,
 * and a press on it must still open the Session.
 */
export function SessionRowHoverActions({
  onActiveBackground,
  menuOpen,
  children,
}: {
  /** The row wears `bg-bg-active` (open row or Hive home), so the gradient must blend into it. */
  readonly onActiveBackground: boolean
  readonly menuOpen: boolean
  readonly children: React.ReactNode
}) {
  return (
    <span
      className={cn(
        'pointer-events-none absolute top-1.5 right-2 z-10 flex gap-px pl-3.5 transition-opacity *:pointer-events-auto',
        // A one-line row that ends in its change request glyph keeps the glyph in view and reachable.
        'group-has-data-one-line-glyph:right-7.5',
        'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100',
        menuOpen ? 'opacity-100' : null,
        onActiveBackground
          ? '[background:linear-gradient(90deg,transparent,var(--color-bg-active)_22%)]'
          : '[background:linear-gradient(90deg,transparent,var(--color-bg-hover)_22%)]',
      )}
    >
      {children}
    </span>
  )
}
