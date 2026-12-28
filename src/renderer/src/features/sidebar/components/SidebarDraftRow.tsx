import { Edit3 } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import type { SidebarRowDensity } from '../constants/sidebar-layout'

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
  readonly density?: SidebarRowDensity
  /** Legacy boolean density prop kept for compatibility. */
  readonly detailed?: boolean
  /** The draft is what the main area shows; false while a Sidebar page is open over it. */
  readonly current: boolean
  readonly onSelect: () => void
}

export function SidebarDraftRow({
  title,
  label,
  density: explicitDensity,
  detailed = false,
  current,
  onSelect,
}: SidebarDraftRowProps) {
  const density: SidebarRowDensity = explicitDensity ?? (detailed ? 'card' : 'oneline')
  const isCard = density !== 'oneline'

  return (
    <div className={isCard ? 'px-1.5' : 'px-1'}>
      <Button
        variant="unstyled"
        type="button"
        aria-current={current ? 'true' : undefined}
        aria-label={label}
        onClick={onSelect}
        data-qa="sidebar-draft-row"
        style={DRAFT_ROW_STYLE}
        className={cn(
          'group flex w-full items-start gap-2 text-left transition-colors',
          isCard
            ? 'rounded-lg border border-dashed border-border-light bg-bg-tertiary/40 px-2.5 py-1.5 hover:bg-bg-hover'
            : 'rounded-md px-2 py-1.5 hover:bg-bg-hover',
          current ? 'border-border-light bg-bg-active' : null,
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
            {isCard ? null : (
              <span className="flex-none font-bold text-xs tracking-wide text-(--row-color) leading-normal">
                Draft
              </span>
            )}
          </span>
          {isCard ? (
            <span className="flex h-4 min-w-0 items-center justify-between gap-1.5 text-xs text-text-tertiary leading-normal">
              <span className="shrink-0 font-semibold text-(--row-color)">Draft</span>
              <span className="flex-none">unsaved</span>
            </span>
          ) : null}
        </span>
      </Button>
    </div>
  )
}
