import type { ShortcutBinding } from '@shared/types/shortcuts'
import { Search } from 'lucide-react'
import { useEffect, useRef } from 'react'
import type { SidebarSearchKey } from '../model'
import { useSidebarFilterStore } from '../state/sidebar-filter-store'
import { SidebarActionRow, SidebarShortcutBadge } from './SidebarActionRow'

/** Mod+F, registered directly by `useSidebarSearchShortcut` and reserved in `RESERVED_SHORTCUT_KEYS`. */
const SEARCH_SHORTCUT: ShortcutBinding = { key: 'F', mod: true }

const LIST_KEYS = new Set<string>(['ArrowDown', 'ArrowUp', 'Enter'])

function isListKey(key: string): key is SidebarSearchKey {
  return LIST_KEYS.has(key)
}

/**
 * The field as a combobox over the search list (WAI-ARIA APG, list autocomplete): the list names
 * its highlighted option through `aria-activedescendant`, so the arrows move the highlight while
 * the person keeps typing.
 */
export interface SidebarSearchCombobox {
  readonly listboxId: string
  /** The DOM id of the highlighted option, or null when none is. */
  readonly activeOptionId: string | null
  /** The search list is on screen in place of the sections. */
  readonly expanded: boolean
  readonly onListKey: (key: SidebarSearchKey) => void
}

export interface SidebarSearchFieldModel {
  readonly value: string
  readonly onChange: (value: string) => void
  /** A State chip's list is open, which keeps the field open with nothing typed. */
  readonly stateActive: boolean
  readonly combobox: SidebarSearchCombobox
}

/**
 * The Search action row, which becomes the text field in place (ADR 0091, decision 10).
 *
 * The row, Mod+F or a State chip opens the field and focuses it. Escape clears the query and the
 * chip, closes the field and puts the row back with focus on it, which brings the sections back.
 * Leaving an empty field puts the row back too; a field holding a query or opened by a chip stays,
 * because its list is still on screen.
 */
export function SidebarSearchRow({ search }: { readonly search: SidebarSearchFieldModel }) {
  const searchOpen = useSidebarFilterStore((state) => state.searchOpen)
  const requestFocus = useSidebarFilterStore((state) => state.requestFocus)
  const closeSearch = useSidebarFilterStore((state) => state.closeSearch)
  const clearSearch = useSidebarFilterStore((state) => state.clear)
  const rowRef = useRef<HTMLButtonElement>(null)
  // Escape returns focus to the row; a click elsewhere leaves focus where it went.
  const focusRowOnClose = useRef(false)
  const open = searchOpen || search.value !== '' || search.stateActive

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
      value={search.value}
      onChange={search.onChange}
      combobox={search.combobox}
      onEscape={() => {
        focusRowOnClose.current = true
        clearSearch()
        closeSearch()
      }}
      onLeaveEmpty={closeSearch}
    />
  )
}

/**
 * The field: Sidebar search's text, through `sidebar-filter-store`. While it holds a query the
 * ranked list takes the place of the sections, and the arrows, Enter and Escape act on that list.
 *
 * Its metrics fit the row it replaces, a 30px field with the shortcut hint on the right, so
 * opening it moves nothing below it.
 */
function SidebarSearchField({
  value,
  onChange,
  combobox,
  onEscape,
  onLeaveEmpty,
}: {
  readonly value: string
  readonly onChange: (value: string) => void
  readonly combobox: SidebarSearchCombobox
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
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={combobox.expanded}
        aria-controls={combobox.expanded ? combobox.listboxId : undefined}
        aria-activedescendant={combobox.activeOptionId ?? undefined}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onBlur={(event) => {
          if (event.currentTarget.value === '') onLeaveEmpty()
        }}
        onKeyDown={(event) => {
          // During an IME composition these keys pick and confirm the text, not a row.
          if (event.nativeEvent.isComposing) return
          if (isListKey(event.key)) {
            if (!combobox.expanded) return
            event.preventDefault()
            combobox.onListKey(event.key)
            return
          }
          if (event.key !== 'Escape') return
          event.preventDefault()
          event.stopPropagation()
          onEscape()
        }}
        aria-label="Search sessions"
        placeholder="Search sessions…"
        className="min-w-0 flex-1 border-0 bg-transparent text-xs text-text-primary outline-none placeholder:text-text-tertiary"
      />
      <SidebarShortcutBadge shortcut={SEARCH_SHORTCUT} />
    </div>
  )
}
