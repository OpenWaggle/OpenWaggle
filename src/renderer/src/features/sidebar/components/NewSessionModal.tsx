import { FolderPlus, SquarePen, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { useChatStore } from '@/features/chat/state'
import { useParallelWaggleGroups } from '@/features/parallel-waggle'
import { useOpenProjectPath, useSessions } from '@/features/sessions/hooks'
import { usePreferencesStore } from '@/features/settings/state'
import { formatShortcutBinding } from '@/shared/lib/shortcut-display'
import { Button } from '@/shared/ui/Button'
import { ModalDialog } from '@/shared/ui/ModalDialog'
import { useUIStore } from '@/shell/ui-store'
import { useNewSessionModalActions } from '../hooks/useNewSessionModalActions'
import {
  buildNewSessionProjectOptions,
  filterNewSessionProjects,
  matchesNewChatOption,
} from '../lib/new-session-projects'
import { usePinnedSessionsStore } from '../state/pinned-sessions-store'
import { NEW_SESSION_CHAT_ITEM_ID, NewSessionModalList } from './NewSessionModalList'

function NewSessionModalSearchHeader({
  inputRef,
  listboxId,
  activeOptionId,
  hasItems,
  query,
  onQueryChange,
  onKeyDown,
  onClose,
}: {
  readonly inputRef: React.RefObject<HTMLInputElement | null>
  readonly listboxId: string
  readonly activeOptionId: string | undefined
  readonly hasItems: boolean
  readonly query: string
  readonly onQueryChange: (value: string) => void
  readonly onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => void
  readonly onClose: () => void
}) {
  return (
    <div className="flex items-center gap-2 border-b border-border px-3.5 py-2.5">
      <SquarePen aria-hidden="true" className="size-4 shrink-0 text-accent" />
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-label="Choose a project for the new session"
        aria-autocomplete="list"
        aria-expanded={hasItems}
        aria-controls={listboxId}
        aria-activedescendant={activeOptionId}
        placeholder="Start new session in project…"
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={onKeyDown}
        className="min-w-0 flex-1 border-0 bg-transparent text-sm text-text-primary outline-none placeholder:text-text-muted"
      />
      <Button
        variant="ghost"
        size="icon-sm"
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="shrink-0 text-text-tertiary hover:text-text-primary"
      >
        <X aria-hidden="true" className="size-3.5" />
      </Button>
    </div>
  )
}

function NewSessionModalFooter({ onAddProject }: { readonly onAddProject: () => void }) {
  return (
    <div className="flex items-center justify-between gap-2 border-t border-border bg-bg-tertiary/40 px-3 py-2">
      <Button
        variant="ghost"
        size="sm"
        type="button"
        onClick={onAddProject}
        className="gap-1.5 text-xs text-text-secondary hover:text-text-primary"
      >
        <FolderPlus aria-hidden="true" className="size-3.5 text-accent" />
        <span>Add project folder…</span>
      </Button>
      <span className="text-xs text-text-muted">↑↓ navigate · ↵ select · Esc</span>
    </div>
  )
}

/**
 * Project picker modal for starting a new Session (ADR 0093 amendment).
 *
 * Lists every known project regardless of whether the sidebar currently hides it for having 0
 * unpinned sessions, plus a "No project (New chat)" entry at the top and "Add project folder…"
 * in the footer. Each project row carries inline actions so hidden projects remain manageable.
 */
export function NewSessionModal() {
  const close = useUIStore((state) => state.closeNewSessionModal)
  const actions = useNewSessionModalActions(close)
  const recentProjects = usePreferencesStore((state) => state.settings.recentProjects)
  const projectDisplayNames = usePreferencesStore((state) => state.settings.projectDisplayNames)
  const newChatBinding = usePreferencesStore(
    (state) => state.settings.shortcutBindings['chats.new'],
  )
  const openProjectPath = useOpenProjectPath()
  const sessions = useSessions().sessions
  const pins = usePinnedSessionsStore((state) => state.pins)
  const { groups: parallelWaggleGroups } = useParallelWaggleGroups()
  const draftProjectPath = useChatStore((state) => state.draftSession?.projectPath ?? null)

  const [query, setQuery] = useState('')
  const [highlightedIndex, setHighlightedIndex] = useState(0)
  const [openMenuPath, setOpenMenuPath] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const listboxId = useId()

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const allProjects = buildNewSessionProjectOptions({
    recentProjects,
    currentProjectPath: openProjectPath,
    sessions,
    pinnedSessionIds: pins.map((pin) => String(pin.sessionId)),
    parallelWaggleGroups,
    projectDisplayNames,
    draftProjectPath,
  })
  const filteredProjects = filterNewSessionProjects(allProjects, query)
  const showChatOption = matchesNewChatOption(query)

  const itemKeys = [
    ...(showChatOption ? [NEW_SESSION_CHAT_ITEM_ID] : []),
    ...filteredProjects.map((option) => option.path),
  ]
  const safeIndex = itemKeys.length === 0 ? -1 : Math.min(highlightedIndex, itemKeys.length - 1)
  const activeKey = safeIndex >= 0 ? (itemKeys[safeIndex] ?? null) : null
  const optionDomId = (key: string) => `${listboxId}-opt-${encodeURIComponent(key)}`
  const newChatShortcutLabel = newChatBinding ? formatShortcutBinding(newChatBinding) : null

  function handleInputKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'ArrowDown' && itemKeys.length > 0) {
      event.preventDefault()
      setHighlightedIndex((current) => (current + 1) % itemKeys.length)
      return
    }
    if (event.key === 'ArrowUp' && itemKeys.length > 0) {
      event.preventDefault()
      setHighlightedIndex((current) => (current - 1 + itemKeys.length) % itemKeys.length)
      return
    }
    if (event.key === 'Enter' && activeKey !== null) {
      event.preventDefault()
      if (activeKey === NEW_SESSION_CHAT_ITEM_ID) actions.startChat()
      else void actions.selectProject(activeKey)
      return
    }
    if (event.key === 'Escape' && openMenuPath !== null) {
      event.preventDefault()
      event.stopPropagation()
      setOpenMenuPath(null)
    }
  }

  return (
    <ModalDialog
      label="Start new session"
      onClose={close}
      className="max-w-120 overflow-hidden p-0"
    >
      <div data-qa="new-session-modal" className="flex flex-col">
        <NewSessionModalSearchHeader
          inputRef={inputRef}
          listboxId={listboxId}
          activeOptionId={activeKey === null ? undefined : optionDomId(activeKey)}
          hasItems={itemKeys.length > 0}
          query={query}
          onQueryChange={(nextQuery) => {
            setQuery(nextQuery)
            setHighlightedIndex(0)
            setOpenMenuPath(null)
          }}
          onKeyDown={handleInputKeyDown}
          onClose={close}
        />

        <NewSessionModalList
          listboxId={listboxId}
          optionDomId={optionDomId}
          showChatOption={showChatOption}
          filteredProjects={filteredProjects}
          selection={{ activeKey, safeIndex, onHighlightIndex: setHighlightedIndex }}
          menu={{
            openPath: openMenuPath,
            onTogglePath: (path) => setOpenMenuPath((current) => (current === path ? null : path)),
            onClose: () => setOpenMenuPath(null),
          }}
          chatOption={{ shortcutLabel: newChatShortcutLabel, onSelect: actions.startChat }}
          rowActions={{
            onSelect: (path) => {
              void actions.selectProject(path)
            },
            onOpenInFinder: actions.openInFinder,
            onRename: actions.rename,
            onRemove: actions.remove,
          }}
        />

        <NewSessionModalFooter
          onAddProject={() => {
            void actions.addProject()
          }}
        />
      </div>
    </ModalDialog>
  )
}
