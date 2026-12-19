import type { SessionSummary } from '@shared/types/session'
import { AlertTriangle, ChevronDown, ChevronRight, MoreHorizontal } from 'lucide-react'
import { SessionTitleInput, type SessionTitleRenameController } from '@/features/session-title'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'

/**
 * Parts of a session row, one line or two, split out so the row file stays assembly only.
 */

export interface SessionBranchDisclosure {
  readonly visible: boolean
  readonly collapsed: boolean
  readonly onToggle?: () => void
}

/**
 * Branch disclosure chevron. Owns its own defaults so a row can pass the optional state
 * straight through without unpacking it.
 */
export function SessionBranchDisclosureButton({
  disclosure,
}: {
  readonly disclosure: SessionBranchDisclosure | undefined
}) {
  if (disclosure === undefined || !disclosure.visible) return null

  const { collapsed, onToggle } = disclosure
  const DisclosureIcon = collapsed ? ChevronRight : ChevronDown

  return (
    <Button
      variant="unstyled"
      type="button"
      aria-label={collapsed ? 'Expand branches' : 'Collapse branches'}
      onClick={(event) => {
        event.stopPropagation()
        onToggle?.()
      }}
      className="relative z-10 mt-0.5 flex size-4 shrink-0 items-center justify-center rounded text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-secondary"
    >
      <DisclosureIcon className="size-3" />
    </Button>
  )
}

/**
 * The row's status glyph, in a fixed slot so titles align whether or not a session has one.
 *
 * Interruption wins the slot when a run stopped partway, because a run needing a human
 * outranks background liveness. The status still shows its word on line two.
 */
export function SessionRowGlyph({
  StatusIcon,
  animateClass,
  hasInterruptedRun,
}: {
  readonly StatusIcon: React.ComponentType<{ className?: string }> | null
  readonly animateClass: string | null
  readonly hasInterruptedRun: boolean
}) {
  const Icon = hasInterruptedRun ? AlertTriangle : StatusIcon

  return (
    <span
      data-qa="sidebar-row-glyph"
      title={hasInterruptedRun ? 'A run was interrupted in this session' : undefined}
      className="grid h-4.5 w-3.5 flex-none place-items-center text-(--row-color)"
    >
      {Icon === null ? null : (
        /*
         * The animation runs on an HTML box around the icon, not on the SVG: Chromium cannot run
         * an SVG element's animation on the compositor, so a pulsing working icon restyled and
         * repainted the window on every frame of a Run.
         */
        <span
          data-qa="sidebar-row-glyph-motion"
          className={cn(
            'grid size-3.5 place-items-center',
            hasInterruptedRun ? null : animateClass,
          )}
        >
          <Icon className="size-3.5" />
        </span>
      )}
    </span>
  )
}

const TITLE_TEXT_QA = 'sidebar-row-title'
/** F2 renames the focused row, the platform convention for renaming the selected item. */
const RENAME_KEY = 'F2'

function isTitleText(target: EventTarget) {
  return target instanceof HTMLElement && target.getAttribute('data-qa') === TITLE_TEXT_QA
}

/**
 * Line one. On a two-line row the title owns the full width and nothing shares it. A one-line row
 * passes `trailing`, its Worker count and time, which keep their width while the title truncates.
 */
export function SessionRowTitle({
  isActive,
  isInFlight,
  session,
  rename,
  onSelect,
  trailing,
  descriptionId,
}: {
  readonly isActive: boolean
  /** In-flight rows recede, so prominence stays with rows that need a human. */
  readonly isInFlight: boolean
  readonly session: SessionSummary
  readonly rename: SessionTitleRenameController
  readonly onSelect: () => void
  /** What follows the title on a one-line row. */
  readonly trailing?: React.ReactNode
  /** The element that describes the row, for a one-line row whose second line is not drawn. */
  readonly descriptionId?: string
}) {
  const { isEditing, returnFocusRef, start: startRename } = rename
  if (isEditing) {
    return (
      <span
        data-qa="sidebar-row-title-line"
        className="relative z-20 flex h-4.5 min-w-0 items-center gap-1.5"
      >
        <SessionTitleInput rename={rename} className="font-medium text-sm leading-normal" />
        {trailing}
      </span>
    )
  }

  return (
    <span data-qa="sidebar-row-title-line" className="flex h-4.5 min-w-0 items-center gap-1.5">
      {/*
       * The hit area is the whole row, not the width of the title text.
       *
       * A two-line row is 48px tall and 316px wide while the title occupies one short line, and a
       * one-line row puts its time beside the title, so a button sized to its own text leaves most
       * of the row dead to clicks. The pseudo-element
       * stretches this control over the row's padding box instead, which keeps one focusable
       * element with the title as its accessible name. Controls that do something else are
       * layered above it.
       */}
      <Button
        ref={returnFocusRef}
        variant="unstyled"
        type="button"
        aria-describedby={descriptionId}
        onClick={onSelect}
        onDoubleClick={(event) => {
          if (!isTitleText(event.target)) return
          event.preventDefault()
          startRename()
        }}
        onKeyDown={(event) => {
          if (event.key !== RENAME_KEY) return
          event.preventDefault()
          startRename()
        }}
        className="min-w-0 flex-1 truncate text-left leading-normal after:absolute after:inset-0 after:content-['']"
      >
        {/*
         * The title text sits above the stretched hit area so a double-click on the words, and only
         * on them, starts a rename. A single click still reaches the button and opens the row.
         */}
        <span
          data-qa={TITLE_TEXT_QA}
          className={cn(
            'relative z-10 block w-fit max-w-full truncate font-medium text-sm leading-normal',
            isActive
              ? 'text-text-primary'
              : isInFlight
                ? 'text-text-tertiary'
                : 'text-text-secondary',
          )}
        >
          {session.title}
        </span>
      </Button>
      {trailing}
    </span>
  )
}

export function SessionRowMenuTrigger({
  session,
  onClick,
}: {
  readonly session: SessionSummary
  readonly onClick: (event: React.MouseEvent<HTMLButtonElement>) => void
}) {
  return (
    <Button
      variant="unstyled"
      type="button"
      aria-label={`Open session actions for ${session.title}`}
      onClick={onClick}
      className="flex size-5 items-center justify-center rounded text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-secondary"
    >
      <MoreHorizontal className="size-3.5" />
    </Button>
  )
}
