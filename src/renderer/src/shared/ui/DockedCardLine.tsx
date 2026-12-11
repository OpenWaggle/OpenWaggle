import { ChevronDown, ChevronUp } from 'lucide-react'
import type { ReactNode, Ref } from 'react'
import { DOCKED_FOLD_TOGGLE_ATTRIBUTE } from '@/shared/hooks/useDockedCardFold'
import { cn } from '@/shared/lib/cn'
import { Button } from './Button'

const TOGGLE_MARK = { [DOCKED_FOLD_TOGGLE_ATTRIBUTE]: '' }

/**
 * The container a line's toggle measures: a request's line, whose headline needs its words, names
 * itself so. Other lines do not, and keep their toggle's word at every width.
 */
export const DOCKED_LINE_CONTAINER = '@container/docked-line'

/**
 * The button that folds a docked card to its line and opens it again. The line's and the opened
 * card's toggles are the same button in the same place, at the card's bottom right, so a second
 * click lands on the toggle and never on a decision that took its place. With `iconOnly` it is a
 * 32px chevron, named by `showLabel` or `hideLabel`; otherwise it shows `showLabel`, or "Hide"
 * named `hideLabel` once open. Hide is 5rem wide at least, so it covers the place of the line's
 * toggle. That one is 5rem too, but in a small chat only as wide as its words, and in a request's
 * line under 12rem (`DOCKED_LINE_CONTAINER`) its chevron alone, still named by its word: at 125% on
 * a 320px phone page its 5rem left the headline 81px of the 86.5px "Allow action" needs, and its
 * words' 91px left the words without room for the ellipsis.
 */
export interface DockedFoldToggleProps {
  readonly expanded: boolean
  readonly showLabel: string
  readonly hideLabel: string
  readonly onToggle: () => void
  /**
   * The chevron alone: the line's toggle beside a primary action, and the card's in its place. A
   * line's toggle given it keeps it with no primary action, as the branch summary's does.
   */
  readonly iconOnly?: boolean
}

export function DockedFoldToggle({
  expanded,
  showLabel,
  hideLabel,
  iconOnly = false,
  onToggle,
}: DockedFoldToggleProps) {
  const Chevron = expanded ? ChevronUp : ChevronDown
  const name = expanded ? hideLabel : showLabel
  if (iconOnly) {
    return (
      <Button
        {...TOGGLE_MARK}
        aria-expanded={expanded}
        aria-label={name}
        className="size-8 shrink-0"
        onClick={() => onToggle()}
        size="icon-md"
        title={name}
        variant="ghost"
      >
        <Chevron aria-hidden="true" className="size-3.5" />
      </Button>
    )
  }
  return (
    <Button
      {...TOGGLE_MARK}
      aria-expanded={expanded}
      {...(expanded ? { 'aria-label': hideLabel } : {})}
      align="center"
      className={cn(
        'min-w-20 shrink-0 pointer-coarse:min-h-touch',
        expanded ? null : 'chat-small:min-w-0',
      )}
      onClick={() => onToggle()}
      size="xs"
      variant="secondary"
    >
      <span className="inline-flex items-center gap-1">
        <span className={expanded ? undefined : '@max-[12rem]/docked-line:sr-only'}>
          {expanded ? 'Hide' : showLabel}
        </span>
        <Chevron aria-hidden="true" className="size-3" />
      </span>
    </Button>
  )
}

/**
 * A line's text that keeps what the card is whole: `name` does not truncate, and `detail` follows
 * it only where at least 6rem of it shows, or it would end the line in one cut word. Where it does
 * not fit it wraps to a second line that is clipped away.
 */
export function DockedLineLabel({
  name,
  detail,
}: {
  readonly name: ReactNode
  readonly detail: ReactNode
}) {
  return (
    <span className="flex h-4 min-w-0 flex-wrap items-baseline gap-x-1.5 overflow-hidden">
      {name}
      {detail === null ? null : <span className="min-w-24 flex-1 basis-0 truncate">{detail}</span>}
    </span>
  )
}

/**
 * A card docked above the composer, folded to one line in a short chat
 * (`docs/specs/session-pop-out.md`, "The chat surface at small sizes"): what it is, truncated with
 * the whole text in its tooltip and accessible name, its primary action, and the fold toggle.
 * `primary` may be left out when opening the card is the primary action. The line is named once:
 * by itself, or with `named={false}` by its parent.
 */
export function DockedCardLine({
  ref,
  icon,
  label,
  description,
  primary,
  toggle,
  named = true,
  className,
}: {
  readonly ref?: Ref<HTMLDivElement>
  readonly icon: ReactNode
  /** What the card is, as it starts the line. */
  readonly label: ReactNode
  /** The whole text the line truncates, for its tooltip and accessible name. */
  readonly description: string
  readonly primary?: ReactNode
  /** `expanded` when the line is the bottom row of an opened card (the queue's). */
  readonly toggle: DockedFoldToggleProps
  readonly named?: boolean
  readonly className?: string
}) {
  return (
    <div
      ref={ref}
      {...(named ? { 'aria-label': description, role: 'group' } : {})}
      className={cn('flex min-h-10 min-w-0 items-center gap-2 text-xs', className)}
      data-docked-card={toggle.expanded ? 'line' : 'collapsed'}
    >
      {icon}
      {/* Its text is in the line's name already; the tooltip is for the eye. */}
      <span
        aria-hidden="true"
        className="min-w-0 flex-1 truncate text-text-secondary"
        title={description}
      >
        {label}
      </span>
      {primary}
      <DockedFoldToggle {...toggle} iconOnly={toggle.iconOnly ?? primary !== undefined} />
    </div>
  )
}
