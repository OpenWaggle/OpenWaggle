import type { ShortcutBinding } from '@shared/types/shortcuts'
import { Search } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useSidebarFilterStore } from '../state/sidebar-filter-store'
import { SidebarActionRow, SidebarShortcutBadge } from './SidebarActionRow'

/** Mod+F, registered directly by `useSidebarSearchShortcut` and reserved in `RESERVED_SHORTCUT_KEYS`. */
const SEARCH_SHORTCUT: ShortcutBinding = { key: 'F', mod: true }

/**
 * The Search action row, which becomes the text field in place (ADR 0090, decision 10).
 *
 * The row, or Mod+F, opens the field and focuses it. Escape clears the query and the state chip,
 * as it always has, and puts the row back with focus on it. Leaving an empty field puts the row
 * back too; a field holding a query stays, because the query is still narrowing the lists.
 */
export function SidebarSearchRow({
  value,
  onChange,
}: {
  readonly value: string
  readonly onChange: (value: string) => void
}) {
  const searchOpen = useSidebarFilterStore((state) => state.searchOpen)
  const requestFocus = useSidebarFilterStore((state) => state.requestFocus)
  const closeSearch = useSidebarFilterStore((state) => state.closeSearch)
  const clearFilters = useSidebarFilterStore((state) => state.clear)
  const rowRef = useRef<HTMLButtonElement>(null)
  // Escape returns focus to the row; a click elsewhere leaves focus where it went.
  const focusRowOnClose = useRef(false)
  const open = searchOpen || value !== ''

  useEffect(() => {
    if (open || !focusRowOnClose.current) return
    focusRowOnClose.current = false
    rowRef.current?.focus()
  }, [open])

  if (!open) {
    return (
      <SidebarActionRow
        ref={rowRef}
        label="Search"
        shortcut={SEARCH_SHORTCUT}
        icon={Search}
        onClick={requestFocus}
      />
    )
  }

  return (
    <SidebarSearchField
      value={value}
      onChange={onChange}
      onEscape={() => {
        focusRowOnClose.current = true
        clearFilters()
        closeSearch()
      }}
      onLeaveEmpty={closeSearch}
    />
  )
}

/**
 * The field: it narrows the lists in place by text, through `sidebar-filter-store`.
 *
 * Its metrics fit the row it replaces, a 30px field with the shortcut hint on the right, so
 * opening it moves nothing below it.
 */
function SidebarSearchField({
  value,
  onChange,
  onEscape,
  onLeaveEmpty,
}: {
  readonly value: string
  readonly onChange: (value: string) => void
  readonly onEscape: () => void
  readonly onLeaveEmpty: () => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const focusRequest = useSidebarFilterStore((state) => state.focusRequest)

  /*
   * The field focuses itself when asked, rather than the shortcut reaching across the tree for it.
   *
   * The shortcut used to query the DOM inside a requestAnimationFrame, which raced the sidebar
   * mounting and flaked under load. Owning focus here means the effect cannot run before the input
   * exists, because the input is what runs it. The request that opened the field is the one it
   * mounts with, so the field opens focused.
   */
  useEffect(() => {
    if (focusRequest === 0) return
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [focusRequest])

  return (
    <div
      data-qa="sidebar-search"
      className="sidebar-search no-drag flex h-7.5 items-center gap-2 rounded-md border border-border-light bg-bg px-2 text-text-tertiary"
    >
      <Search className="size-3.5 flex-none" />
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onBlur={(event) => {
          if (event.currentTarget.value === '') onLeaveEmpty()
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          event.stopPropagation()
          onEscape()
        }}
        aria-label="Filter projects and sessions"
        placeholder="Filter projects and sessions…"
        className="min-w-0 flex-1 border-0 bg-transparent text-xs text-text-primary outline-none placeholder:text-text-tertiary"
      />
      <SidebarShortcutBadge shortcut={SEARCH_SHORTCUT} />
    </div>
  )
}
