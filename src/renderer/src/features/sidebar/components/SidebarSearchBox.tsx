import type { ShortcutBinding } from '@shared/types/shortcuts'
import { Search, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { formatShortcutBinding } from '@/shared/lib/shortcut-display'
import { Button } from '@/shared/ui/Button'
import type { SidebarSearchKey } from '../model'
import { useSidebarFilterStore } from '../state/sidebar-filter-store'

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
  /** The search list is on screen in place of the session sections. */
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
 * Always-visible compact Search combobox inside the sidebar's one-line toolbar.
 *
 * Mod+F or a State chip focuses and selects it via `focusRequest`. While it holds a query or a
 * State chip is active, the ranked search list replaces the session sections below the toolbar,
 * and arrows, Enter and Escape act on that list. Escape clears the query and chip and blurs the
 * field.
 */
export function SidebarSearchInput({ search }: { readonly search: SidebarSearchFieldModel }) {
  const inputRef = useRef<HTMLInputElement>(null)
  const focusRequest = useSidebarFilterStore((state) => state.focusRequest)
  const clearSearch = useSidebarFilterStore((state) => state.clear)

  useEffect(() => {
    if (focusRequest === 0) return
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [focusRequest])

  return (
    <div
      data-qa="sidebar-search"
      className="sidebar-search no-drag flex h-7.5 min-w-0 flex-1 items-center gap-1.5 rounded-md border border-transparent bg-bg-tertiary px-2 text-text-tertiary transition-colors focus-within:border-border-light focus-within:bg-bg focus-within:text-text-primary hover:bg-bg-hover"
    >
      <Search aria-hidden="true" className="size-3.5 flex-none" />
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={search.combobox.expanded}
        aria-controls={search.combobox.expanded ? search.combobox.listboxId : undefined}
        aria-activedescendant={search.combobox.activeOptionId ?? undefined}
        value={search.value}
        onChange={(event) => search.onChange(event.target.value)}
        onKeyDown={(event) => {
          // During an IME composition these keys pick and confirm the text, not a row.
          if (event.nativeEvent.isComposing) return
          if (isListKey(event.key)) {
            if (!search.combobox.expanded) return
            event.preventDefault()
            search.combobox.onListKey(event.key)
            return
          }
          if (event.key !== 'Escape') return
          event.preventDefault()
          event.stopPropagation()
          clearSearch()
          inputRef.current?.blur()
        }}
        aria-label="Search sessions"
        placeholder="Search"
        className="w-0 min-w-0 flex-1 border-0 bg-transparent text-xs text-text-primary outline-none placeholder:text-text-muted"
      />
      {search.value !== '' || search.stateActive ? (
        <Button
          variant="unstyled"
          type="button"
          aria-label="Clear search"
          title="Clear search"
          onClick={() => {
            clearSearch()
            inputRef.current?.focus()
          }}
          className="grid size-4 flex-none place-items-center rounded text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-primary"
        >
          <X aria-hidden="true" className="size-3" />
        </Button>
      ) : (
        <span
          data-qa="sidebar-kb"
          aria-hidden="true"
          className="flex-none rounded border border-border-light bg-bg-secondary px-1 py-0.5 font-mono text-xs text-text-muted leading-none"
        >
          {formatShortcutBinding(SEARCH_SHORTCUT)}
        </span>
      )}
    </div>
  )
}
