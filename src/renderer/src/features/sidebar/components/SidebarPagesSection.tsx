import { useNavigate, useRouterState } from '@tanstack/react-router'
import {
  Archive,
  Brain,
  CalendarClock,
  ChartColumn,
  ChevronDown,
  ChevronRight,
  type LucideIcon,
  MoreHorizontal,
  Network,
  PackageOpen,
  Pickaxe,
  Sparkles,
  Waypoints,
} from 'lucide-react'
import { useId, useState } from 'react'
import { cn } from '@/shared/lib/cn'
import {
  isSidebarPageId,
  SIDEBAR_PAGE_LABELS,
  type SidebarPageId,
} from '@/shared/lib/sidebar-pages'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'
import type { SidebarSectionLayout } from '../lib/sidebar-section-layout'
import { useSidebarViewStore } from '../state/sidebar-view-store'

/** The icons Settings used for the same tabs; Usage & Cost keeps the footer button's. */
const PAGE_ICONS: Readonly<Record<SidebarPageId, LucideIcon>> = {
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

const PAGE_PATH_PREFIX = '/pages/'

/** The page the main area shows, when it shows one. */
function sidebarPageFromPathname(pathname: string) {
  if (!pathname.startsWith(PAGE_PATH_PREFIX)) return null
  const id = pathname.slice(PAGE_PATH_PREFIX.length).split('/')[0] ?? ''
  return isSidebarPageId(id) ? id : null
}

/**
 * The Pages section (ADR 0090, decisions 3 and 9): a row per Sidebar page in the person's order,
 * the first ones shown and the rest behind More. How many show is the section layout's call, so a
 * short window moves rows into More without touching the order. A page opens in the main area
 * beside the sidebar, and its row is marked as the current page.
 */
export function SidebarPagesSection({ layout }: { readonly layout: SidebarSectionLayout }) {
  const pageOrder = useSidebarViewStore((state) => state.pageOrder)
  const personFolded = useSidebarViewStore((state) => state.pagesFolded)
  const setPagesFolded = useSidebarViewStore((state) => state.setPagesFolded)
  const navigate = useNavigate()
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const activePage = sidebarPageFromPathname(pathname)
  const listId = useId()
  const shown = pageOrder.slice(0, layout.pagesShown)
  const rest = pageOrder.slice(layout.pagesShown)

  function open(page: SidebarPageId) {
    void navigate({ to: '/pages/$page', params: { page } })
  }

  return (
    <section aria-label="Pages" data-qa="sidebar-pages" className="shrink-0">
      <Button
        variant="unstyled"
        type="button"
        aria-expanded={!layout.pagesFolded}
        aria-controls={listId}
        data-qa="sidebar-section-head"
        onClick={() => setPagesFolded(!personFolded)}
        className="flex h-6.5 w-full items-center gap-1.5 px-3.5 font-semibold text-xs text-text-tertiary uppercase tracking-wider hover:text-text-secondary"
      >
        <span>Pages</span>
        {layout.pagesFolded ? (
          <ChevronRight aria-hidden="true" className="size-3" />
        ) : (
          <ChevronDown aria-hidden="true" className="size-3" />
        )}
      </Button>
      {layout.pagesFolded ? null : (
        <ul id={listId} className="px-1.5">
          {shown.map((page) => (
            <li key={page}>
              <SidebarPageRow page={page} active={page === activePage} onOpen={() => open(page)} />
            </li>
          ))}
          {layout.pagesMore ? (
            <li>
              <SidebarPagesMore pages={rest} activePage={activePage} onOpen={open} />
            </li>
          ) : null}
        </ul>
      )}
    </section>
  )
}

const PAGE_ROW_CLASS = 'no-drag flex h-7 w-full gap-2 px-2 font-normal text-sm text-text-secondary'

function SidebarPageRow({
  page,
  active,
  onOpen,
}: {
  readonly page: SidebarPageId
  readonly active: boolean
  readonly onOpen: () => void
}) {
  const Icon = PAGE_ICONS[page]
  return (
    <Button
      variant="row"
      size="none"
      radius="md"
      aria-current={active ? 'page' : undefined}
      data-qa="sidebar-page-row"
      data-page={page}
      onClick={onOpen}
      className={cn(PAGE_ROW_CLASS, active && 'bg-bg-active text-text-primary hover:bg-bg-active')}
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0 text-text-tertiary" />
      <span className="min-w-0 truncate">{SIDEBAR_PAGE_LABELS[page]}</span>
    </Button>
  )
}

/** The More row: the count of the pages it holds, and a menu that opens them. */
function SidebarPagesMore({
  pages,
  activePage,
  onOpen,
}: {
  readonly pages: readonly SidebarPageId[]
  readonly activePage: SidebarPageId | null
  readonly onOpen: (page: SidebarPageId) => void
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const holdsActive = activePage !== null && pages.includes(activePage)
  return (
    <Popover
      open={menuOpen}
      onOpenChange={setMenuOpen}
      placement="bottom-start"
      className="min-w-49 py-1"
      role="menu"
      ariaLabel="More pages"
      trigger={
        <Button
          variant="row"
          size="none"
          radius="md"
          aria-label={`More pages, ${String(pages.length)}`}
          data-qa="sidebar-pages-more"
          onClick={() => setMenuOpen(!menuOpen)}
          className={cn(PAGE_ROW_CLASS, holdsActive && 'text-text-primary')}
        >
          <MoreHorizontal aria-hidden="true" className="size-3.5 shrink-0 text-text-tertiary" />
          <span>More</span>
          <span className="ml-auto text-xs text-text-muted tabular-nums">{pages.length}</span>
        </Button>
      }
    >
      {pages.map((page) => {
        const Icon = PAGE_ICONS[page]
        return (
          <Button
            key={page}
            variant="row"
            size="xs"
            radius="none"
            role="menuitem"
            aria-current={page === activePage ? 'page' : undefined}
            onClick={() => {
              setMenuOpen(false)
              onOpen(page)
            }}
            className={cn('gap-2 px-3 text-xs', page === activePage && 'text-accent')}
          >
            <Icon aria-hidden="true" className="size-3 shrink-0" />
            <span className="flex-1">{SIDEBAR_PAGE_LABELS[page]}</span>
          </Button>
        )
      })}
    </Popover>
  )
}
