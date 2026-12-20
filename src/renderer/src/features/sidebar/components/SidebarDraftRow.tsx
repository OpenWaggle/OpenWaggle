import { Edit3 } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'

/**
 * A draft's accent never varies, so the style object is built once rather than per render.
 *
 * text-tertiary rather than text-muted: on the active row background, muted measures
 * 2.58:1, well under the 4.5:1 that AA requires for text, and this row renders on that
 * background while its draft is open. Nothing in this palette clears 4.5:1 against text-muted,
 * so it should never carry text.
 */
const DRAFT_ROW_STYLE: React.CSSProperties & { '--row-color': string } = {
  '--row-color': 'var(--color-text-tertiary)',
}

interface SidebarDraftRowProps {
  readonly title: string
  readonly label: string
  /** Its section's "Detailed rows" is on, so the row is two lines as the Session rows are. */
  readonly detailed: boolean
  /** The draft is what the main area shows; false while a Sidebar page is open over it. */
  readonly current: boolean
  readonly onSelect: () => void
}

/**
 * The unsaved session a project, or a new Chat, is about to start.
 *
 * It is the height of the Session rows around it (ADR 0093, decision 13), so the section's layout
 * counts it as one of them: one line with "Draft" where a row's time goes, or with "Detailed
 * rows" two lines, the second saying "Draft" where a state word goes and "unsaved" where a
 * timestamp goes. A row of another height made the one row that is not yet a session look like a
 * different kind of object, and was cut off in a Chats list one row tall.
 */
export function SidebarDraftRow({
  title,
  label,
  detailed,
  current,
  onSelect,
}: SidebarDraftRowProps) {
  return (
    <Button
      variant="unstyled"
      type="button"
      aria-current={current ? 'true' : undefined}
      aria-label={label}
      onClick={onSelect}
      data-qa="sidebar-draft-row"
      style={DRAFT_ROW_STYLE}
      className={cn(
        'group flex w-full items-start gap-2 py-1.5 pr-2 pl-6 text-left transition-colors hover:bg-bg-hover',
        detailed ? 'min-h-11' : null,
        current ? 'bg-bg-active' : null,
      )}
    >
      <span className="grid h-4.5 w-3.5 flex-none place-items-center text-(--row-color)">
        <Edit3 className="size-3" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex h-4.5 min-w-0 items-center gap-2">
          <span className="block min-w-0 flex-1 truncate font-medium text-sm text-text-primary leading-normal">
            {title}
          </span>
          {detailed ? null : (
            <span className="flex-none font-bold text-xs tracking-wide text-(--row-color) leading-normal">
              Draft
            </span>
          )}
        </span>
        {detailed ? (
          <span className="flex h-4 min-w-0 items-center gap-1.5 text-xs text-text-tertiary leading-normal">
            <span className="flex min-w-0 flex-auto items-center gap-1.5 overflow-hidden whitespace-nowrap">
              <span className="shrink-0 font-bold tracking-wide text-(--row-color)">Draft</span>
            </span>
            <span className="flex flex-none items-center">unsaved</span>
          </span>
        ) : null}
      </span>
    </Button>
  )
}
