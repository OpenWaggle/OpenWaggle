import { ChevronDown, ChevronRight } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'

/**
 * A section heading: label, count, and its controls.
 *
 * One component for Pinned, Projects and Chats because the prototype styles them identically, and
 * two implementations drifted immediately: the app's Projects heading was 30px at 12px medium
 * with no count, against the prototype's 26px at 11px semibold uppercase with one.
 *
 * The controls are always visible (ADR 0093, decision 23). They used to appear only on hover or
 * focus, which hid "Detailed rows" and the section order until the pointer happened to pass over
 * the heading.
 *
 * Deliberately not sticky. When the heading pinned to the top of the scroll area, session rows
 * slid behind it mid-scroll and a half-hidden row collided with the title, which read as a
 * broken layout. The heading now scrolls away with its section, so a row can never render
 * behind it.
 *
 * With `fold`, the label, count and a chevron are one button that folds the section to its heading
 * and back, as the Pages heading does. The controls stay buttons of their own beside it, never
 * inside it. Pinned has no fold.
 */
export function SidebarSectionHead({
  label,
  count,
  fold,
  children,
}: {
  readonly label: string
  readonly count: number
  readonly fold?: SidebarSectionFold
  /** Heading controls, always shown. */
  readonly children?: React.ReactNode
}) {
  return (
    <div
      data-qa="sidebar-section-head"
      className="flex h-6.5 items-center gap-1.5 bg-bg-secondary px-3.5 font-semibold text-xs text-text-tertiary uppercase tracking-wider"
    >
      {fold === undefined ? (
        <SidebarSectionTitle label={label} count={count} />
      ) : (
        <Button
          variant="unstyled"
          type="button"
          aria-label={`${label}, ${count}`}
          aria-expanded={!fold.folded}
          aria-controls={fold.controls ?? undefined}
          data-qa="sidebar-section-fold"
          onClick={fold.onToggle}
          className="flex h-full min-w-0 flex-1 items-center gap-1.5 font-semibold uppercase tracking-wider hover:text-text-secondary"
        >
          <SidebarSectionTitle label={label} count={count} />
          {fold.folded ? (
            <ChevronRight aria-hidden="true" className="size-3 shrink-0" />
          ) : (
            <ChevronDown aria-hidden="true" className="size-3 shrink-0" />
          )}
        </Button>
      )}
      {children === undefined ? null : (
        <span data-qa="sidebar-section-head-actions" className="ml-auto flex gap-0.5">
          {children}
        </span>
      )}
    </div>
  )
}

/** A heading's fold: whether it is folded, the toggle, and the id of what it hides. */
export interface SidebarSectionFold {
  readonly folded: boolean
  readonly onToggle: () => void
  /** The id of the list the heading folds while that list is drawn, else `null`. */
  readonly controls: string | null
}

function SidebarSectionTitle({ label, count }: { readonly label: string; readonly count: number }) {
  return (
    <>
      <span className="min-w-0 truncate">{label}</span>
      <span className="shrink-0 font-medium text-text-muted tracking-normal">{count}</span>
    </>
  )
}

/**
 * A 20px square icon button, the prototype's `.icon-btn`.
 *
 * Shared so header and row actions are the same size everywhere. The app had several sizes.
 */
export function SidebarIconButton({
  label,
  title,
  isActive = false,
  onClick,
  children,
  ...rest
}: {
  readonly label: string
  readonly title?: string
  readonly isActive?: boolean
  readonly onClick: (event: React.MouseEvent<HTMLButtonElement>) => void
  readonly children: React.ReactNode
  // Aria attributes so a Popover trigger can be told it opens a menu, and whether it is open, and
  // a toggle that it is pressed.
} & Record<`data-${string}`, unknown> &
  React.AriaAttributes) {
  return (
    <Button
      variant="unstyled"
      type="button"
      aria-label={label}
      title={title ?? label}
      onClick={onClick}
      {...rest}
      className={cn(
        'grid size-5 flex-none place-items-center rounded transition-colors hover:bg-bg-hover hover:text-text-primary',
        isActive ? 'text-accent' : 'text-text-tertiary',
      )}
    >
      {children}
    </Button>
  )
}
