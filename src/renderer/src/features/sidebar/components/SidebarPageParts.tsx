import {
  Archive,
  Brain,
  CalendarClock,
  ChartColumn,
  type LucideIcon,
  Network,
  PackageOpen,
  Pickaxe,
  Sparkles,
  Waypoints,
} from 'lucide-react'
import { SIDEBAR_PAGE_LABELS, type SidebarPageId } from '@/shared/lib/sidebar-pages'

/** The icons Settings used for the same tabs; Usage & Cost keeps the footer button's. */
export const PAGE_ICONS: Readonly<Record<SidebarPageId, LucideIcon>> = {
  scheduled: CalendarClock,
  memory: Brain,
  usage: ChartColumn,
  archived: Archive,
  skills: Sparkles,
  agents: Pickaxe,
  extensions: PackageOpen,
  mcp: Network,
  waggle: Waypoints,
}

/** A dragged page dims where it started. */
export const PAGE_DRAG_CLASS = 'transition-opacity data-[dragging=true]:opacity-40'

export const PAGE_ROW_CLASS =
  'no-drag flex h-7 w-full gap-2 px-2 font-normal text-sm text-text-secondary'

/**
 * The figures a page row shows after its name (ADR 0090, decision 7): only the two that move while
 * the person works. Read once for the whole section, so the sidebar holds one spend query.
 */
export interface SidebarPageFigures {
  /** Today's spend as `$41.80`, or null while it is unknown or nothing was spent. */
  readonly todaySpend: string | null
  readonly scheduledNeedsAttention: boolean
}

/**
 * The row's accessible name when its figure is text the name must explain. The attention dot names
 * itself ("Needs attention"), so a row holding it keeps the name its content gives.
 */
export function pageRowLabel(page: SidebarPageId, figures: SidebarPageFigures) {
  if (page === 'usage' && figures.todaySpend !== null) {
    return `${SIDEBAR_PAGE_LABELS.usage}, ${figures.todaySpend} today`
  }
  return undefined
}

/** The dot the Settings tab showed, with its name: colour alone says nothing to a screen reader. */
export function PageAttentionDot() {
  return (
    <span
      role="img"
      aria-label="Needs attention"
      data-qa="sidebar-page-attention"
      className="size-1.5 shrink-0 self-center rounded-full bg-warning"
    />
  )
}

/** The figure after a page's name, or nothing for a page without one. */
export function SidebarPageFigure({
  page,
  figures,
}: {
  readonly page: SidebarPageId
  readonly figures: SidebarPageFigures
}) {
  if (page === 'usage' && figures.todaySpend !== null) {
    return (
      <span
        data-qa="sidebar-page-spend"
        className="ml-auto shrink-0 text-xs text-text-muted tabular-nums"
      >
        {figures.todaySpend}
      </span>
    )
  }
  if (page === 'scheduled' && figures.scheduledNeedsAttention) {
    return (
      <span className="ml-auto flex shrink-0 items-center">
        <PageAttentionDot />
      </span>
    )
  }
  return null
}
