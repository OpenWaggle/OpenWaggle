import { ArrowDownToLine, ArrowUpToLine, Ellipsis, Plus, Rows2 } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'
import type { SidebarDetailedRowsSection, SidebarSectionOrder } from '../state/sidebar-view-fields'
import { useSidebarViewStore } from '../state/sidebar-view-store'
import { SidebarIconButton } from './SidebarSectionHead'

const SECTION_LABEL: Readonly<Record<SidebarDetailedRowsSection, string>> = {
  pinned: 'Pinned',
  projects: 'Projects',
  chats: 'Chats',
}

/**
 * "Detailed rows" on a section heading (ADR 0090, decision 19): gives that section's Session rows
 * their second line, and only that section's. A toggle, so it says whether it is on, and its name
 * says which section it changes, since all three headings have one.
 */
export function SidebarDetailedRowsButton({
  section,
}: {
  readonly section: SidebarDetailedRowsSection
}) {
  const on = useSidebarViewStore((state) => state.detailedRows[section])
  const toggle = useSidebarViewStore((state) => state.toggleDetailedRows)
  return (
    <SidebarIconButton
      label={`Detailed rows in ${SECTION_LABEL[section]}`}
      title="Detailed rows"
      aria-pressed={on}
      isActive={on}
      data-qa={`sidebar-detailed-rows-${section}`}
      onClick={() => toggle(section)}
    >
      <Rows2 aria-hidden="true" className="size-3.5" />
    </SidebarIconButton>
  )
}

/** A heading's menu: the "… options" icon and its `role="menu"` panel. */
export function SidebarSectionOptionsMenu({
  label,
  open,
  onSetOpen,
  children,
}: {
  /** "Projects options": the trigger's name and the menu's. */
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

/** The order the item leads to, and what it says, from the side of the section it sits in. */
function sectionOrderMove(section: 'projects' | 'chats', order: SidebarSectionOrder) {
  const first = (section === 'projects') === (order === 'projects-first')
  const other = section === 'projects' ? 'Chats' : 'Projects'
  const next: SidebarSectionOrder = order === 'projects-first' ? 'chats-first' : 'projects-first'
  return { label: first ? `Move below ${other}` : `Move above ${other}`, next, downward: first }
}

/**
 * The Section order item in the Projects and Chats menus (ADR 0090, decision 14). It says where
 * the section goes, so the result shows as it is chosen. Picking it closes the menu and swaps the
 * two; the menu gives focus back to its trigger, which moved with its section.
 */
export function SidebarSectionOrderItem({
  section,
  onDone,
}: {
  readonly section: 'projects' | 'chats'
  /** Closes the menu. */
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

/**
 * The Chats heading's controls (ADR 0090, decisions 15 and 19): "Detailed rows", "New chat", and a
 * menu holding the Section order item. Chats has no sort of its own; the Projects sort orders it.
 */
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
