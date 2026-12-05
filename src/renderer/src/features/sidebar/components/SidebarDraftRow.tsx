import { Edit3 } from 'lucide-react'
import { Button } from '@/shared/ui/Button'

/**
 * A draft's accent never varies, so the style object is built once rather than per render.
 *
 * text-tertiary rather than text-muted: on the active row background, muted measures
 * 2.58:1, well under the 4.5:1 that AA requires for text, and this row always renders on that
 * background. Nothing in this palette clears 4.5:1 against text-muted, so it should never carry
 * text.
 */
const DRAFT_ROW_STYLE: React.CSSProperties & { '--row-color': string } = {
  '--row-color': 'var(--color-text-tertiary)',
}

/**
 * The unsaved session a project, or a new Chat, is about to start.
 *
 * Two lines like every other row, from the prototype: the title on line one, and line two
 * saying "Draft" where a state word goes with "unsaved" where a timestamp goes. It was a 34px
 * single line with a pill on the right, which made the one row that is not yet a session look
 * like a different kind of object.
 */
export function SidebarDraftRow({
  title,
  label,
  onSelect,
}: {
  readonly title: string
  readonly label: string
  readonly onSelect: () => void
}) {
  return (
    <Button
      variant="unstyled"
      type="button"
      aria-current="true"
      aria-label={label}
      onClick={onSelect}
      data-qa="sidebar-draft-row"
      style={DRAFT_ROW_STYLE}
      className="group flex min-h-11 w-full items-start gap-2 bg-bg-active py-1.5 pr-2 pl-6 text-left transition-colors hover:bg-bg-hover"
    >
      <span className="grid h-4.5 w-3.5 flex-none place-items-center text-(--row-color)">
        <Edit3 className="size-3" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex h-4.5 min-w-0 items-center">
          <span className="block w-full truncate font-medium text-sm text-text-primary leading-normal">
            {title}
          </span>
        </span>
        <span className="flex h-4 min-w-0 items-center gap-1.5 text-xs text-text-tertiary leading-normal">
          <span className="flex min-w-0 flex-auto items-center gap-1.5 overflow-hidden whitespace-nowrap">
            <span className="shrink-0 font-bold tracking-wide text-(--row-color)">Draft</span>
          </span>
          <span className="flex flex-none items-center">unsaved</span>
        </span>
      </span>
    </Button>
  )
}
