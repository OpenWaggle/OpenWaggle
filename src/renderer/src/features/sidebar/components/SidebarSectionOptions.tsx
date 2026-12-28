import { ArrowDownToLine, ArrowUpToLine, Ellipsis, Plus, SlidersHorizontal } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'
import type { SidebarDetailedRowsSection, SidebarSectionOrder } from '../state/sidebar-view-fields'
import { useSidebarViewStore } from '../state/sidebar-view-store'
import { SidebarIconButton } from './SidebarSectionHead'

const LazySidebarDisplayPopover = lazy(() =>
  import('./SidebarDeferredSurfaces').then((module) => ({
    default: module.SidebarDisplayPopover,
  })),
)

const SECTION_LABEL: Readonly<Record<SidebarDetailedRowsSection, string>> = {
  pinned: 'Pinned',
  projects: 'Projects',
  chats: 'Chats',
}

/**
 * Per-section Display popover trigger on the heading of Pinned, Projects, and Chats (ADR 0093,
 * 2026-12-27 amendment). Loads the popover body lazily on first open so density controls and
 * placement logic stay out of the sidebar's first-load chunk.
 */
export function SidebarDetailedRowsButton({
  section,
}: {
  readonly section: SidebarDetailedRowsSection
}) {
  const [open, setOpen] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const density = useSidebarViewStore((state) => state.rowDensity[section])
  const sectionName = SECTION_LABEL[section]
  const trigger = (
    <SidebarIconButton
      label={`Row display options in ${sectionName}`}
      title="Row display options"
      aria-haspopup="dialog"
      aria-expanded={open}
      isActive={open || density !== 'oneline'}
      data-qa={`sidebar-detailed-rows-${section}`}
      onClick={() => {
        setLoaded(true)
        setOpen((current) => !current)
      }}
    >
      <SlidersHorizontal aria-hidden="true" className="size-3.5" />
    </SidebarIconButton>
  )

  if (!loaded) return trigger
  return (
    <Suspense fallback={trigger}>
      <LazySidebarDisplayPopover
        section={section}
        sectionName={sectionName}
        open={open}
        onOpenChange={setOpen}
        trigger={trigger}
      />
    </Suspense>
  )
}

/** A heading's menu: the "… options" icon and its `role="menu"` panel. */
export function SidebarSectionOptionsMenu({
  label,
  open,
  onSetOpen,
  children,
}: {
  readonly label: string
  readonly open: boolean
  readonly onSetOpen: (open: boolean) => void
  readonly children: React.ReactNode
}) {
  return (
    <Popover
      open={open}
      onOpenChange={onSetOpen}
      placement="bottom-end"
      className="min-w-49 py-1"
      role="menu"
      ariaLabel={label}
      trigger={
        <SidebarIconButton label={label} isActive={open} onClick={() => onSetOpen(!open)}>
          <Ellipsis aria-hidden="true" className="size-3.5" />
        </SidebarIconButton>
      }
    >
      {children}
    </Popover>
  )
}

function sectionOrderMove(section: 'projects' | 'chats', order: SidebarSectionOrder) {
  const first = (section === 'projects') === (order === 'projects-first')
  const other = section === 'projects' ? 'Chats' : 'Projects'
  const next: SidebarSectionOrder = order === 'projects-first' ? 'chats-first' : 'projects-first'
  return { label: first ? `Move below ${other}` : `Move above ${other}`, next, downward: first }
}

export function SidebarSectionOrderItem({
  section,
  onDone,
}: {
  readonly section: 'projects' | 'chats'
  readonly onDone: () => void
}) {
  const order = useSidebarViewStore((state) => state.sectionOrder)
  const setSectionOrder = useSidebarViewStore((state) => state.setSectionOrder)
  const move = sectionOrderMove(section, order)
  const Icon = move.downward ? ArrowDownToLine : ArrowUpToLine
  return (
    <Button
      variant="row"
      size="xs"
      radius="none"
      role="menuitem"
      data-qa={`sidebar-section-order-${section}`}
      onClick={() => {
        onDone()
        setSectionOrder(move.next)
      }}
      className="gap-2 px-3 text-xs"
    >
      <Icon aria-hidden="true" className="size-3 shrink-0" />
      <span className="flex-1">{move.label}</span>
    </Button>
  )
}

export function SidebarChatsHeadActions({ onNewChat }: { readonly onNewChat: () => void }) {
  const [menuOpen, setMenuOpen] = useState(false)
  return (
    <>
      <SidebarDetailedRowsButton section="chats" />
      <SidebarIconButton label="New chat" onClick={onNewChat}>
        <Plus aria-hidden="true" className="size-3.5" />
      </SidebarIconButton>
      <SidebarSectionOptionsMenu label="Chats options" open={menuOpen} onSetOpen={setMenuOpen}>
        <SidebarSectionOrderItem section="chats" onDone={() => setMenuOpen(false)} />
      </SidebarSectionOptionsMenu>
    </>
  )
}
