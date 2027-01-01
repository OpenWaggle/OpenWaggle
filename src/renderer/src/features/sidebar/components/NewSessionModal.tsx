import { useQuery } from '@tanstack/react-query'
import { FolderGit2, FolderPlus, SquarePen, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { useParallelWaggleGroups } from '@/features/parallel-waggle'
import { useProjectCloneStore } from '@/features/repository-clone/state'
import { useOpenProjectPath, useSessions } from '@/features/sessions/hooks'
import { usePreferencesStore } from '@/features/settings/state'
import { projectUseQueryOptions } from '@/queries/project-use'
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
      <SquarePen aria-hidden="true" className="size-4 shrink-0 text-text-tertiary" />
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

function NewSessionModalFooter({
  onAddProject,
  onCloneRepository,
}: {
  readonly onAddProject: () => void
  readonly onCloneRepository: () => void
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-bg-tertiary/40 px-3 py-2">
      <div className="flex flex-wrap items-center gap-1">
        <Button
          variant="ghost"
          size="sm"
          type="button"
          onClick={onAddProject}
          className="gap-1.5 text-xs text-text-secondary hover:text-text-primary"
        >
          <FolderPlus aria-hidden="true" className="size-3.5 text-text-tertiary" />
          <span>Add project folder…</span>
        </Button>
        <Button
          variant="ghost"
          size="sm"
          type="button"
          onClick={onCloneRepository}
          className="gap-1.5 text-xs text-text-secondary hover:text-text-primary"
        >
          <FolderGit2 aria-hidden="true" className="size-3.5 text-text-tertiary" />
          <span>Clone a repository…</span>
        </Button>
      </div>
      <span className="text-xs text-text-muted">↑↓ navigate · ↵ select · Esc</span>
    </div>
  )
}

function handleNewSessionInputKeyDown(
  event: React.KeyboardEvent<HTMLInputElement>,
  input: {
    readonly itemKeys: readonly string[]
    readonly activeKey: string | null
    readonly openMenuPath: string | null
    readonly onMoveHighlight: (delta: 1 | -1) => void
    readonly onSelectKey: (key: string) => void
    readonly onCloseMenu: () => void
  },
) {
  if (event.nativeEvent.isComposing) return
  if (event.key === 'ArrowDown' && input.itemKeys.length > 0) {
    event.preventDefault()
    input.onMoveHighlight(1)
    return
  }
  if (event.key === 'ArrowUp' && input.itemKeys.length > 0) {
    event.preventDefault()
    input.onMoveHighlight(-1)
    return
  }
  if (event.key === 'Enter' && input.activeKey !== null) {
    event.preventDefault()
    input.onSelectKey(input.activeKey)
    return
  }
  if (event.key === 'Escape' && input.openMenuPath !== null) {
    event.preventDefault()
    event.stopPropagation()
    input.onCloseMenu()
  }
}

/**
 * Project picker modal for starting a new Session (ADR 0093 amendment).
 *
 * Lists every known project regardless of whether the sidebar currently hides it for having 0
 * unpinned sessions, plus a "No project (New chat)" entry at the top and "Add project folder…"
 * in the footer. Each project row carries inline actions so hidden projects remain manageable.
 */
function useNewSessionModalData() {
  const recentProjects = usePreferencesStore((state) => state.settings.recentProjects)
  const projectDisplayNames = usePreferencesStore((state) => state.settings.projectDisplayNames)
  const favoriteProjects = usePreferencesStore((state) => state.settings.favoriteProjects)
  const projectUse = useQuery(projectUseQueryOptions())
  const newChatBinding = usePreferencesStore(
    (state) => state.settings.shortcutBindings['chats.new'],
  )
  const openProjectPath = useOpenProjectPath()
  const { sessions, sessionsNextCursor } = useSessions()
  const pins = usePinnedSessionsStore((state) => state.pins)
  const { groups: parallelWaggleGroups } = useParallelWaggleGroups()

  const allProjects = buildNewSessionProjectOptions({
    recentProjects,
    currentProjectPath: openProjectPath,
    sessions,
    pinnedSessionIds: pins.map((pin) => String(pin.sessionId)),
    parallelWaggleGroups,
    projectDisplayNames,
    favoriteProjects,
    projectUse: projectUse.data ?? [],
  })
  return {
    allProjects,
    hasMoreSessions: sessionsNextCursor !== null,
    newChatShortcutLabel: newChatBinding ? formatShortcutBinding(newChatBinding) : null,
  }
}

export function NewSessionModal() {
  const close = useUIStore((state) => state.closeNewSessionModal)
  const openCloneRepositoryModal = () => {
    close()
    useProjectCloneStore.getState().openDialog()
  }
  const actions = useNewSessionModalActions(close)
  const { allProjects, hasMoreSessions, newChatShortcutLabel } = useNewSessionModalData()

  const [query, setQuery] = useState('')
  const [highlightedIndex, setHighlightedIndex] = useState(0)
  const [highlightedByKey, setHighlightedByKey] = useState(false)
  const [openMenuPath, setOpenMenuPath] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const listboxId = useId()

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const filteredProjects = filterNewSessionProjects(allProjects, query)
  const showChatOption = matchesNewChatOption(query)

  const itemKeys = [
    ...(showChatOption ? [NEW_SESSION_CHAT_ITEM_ID] : []),
    ...filteredProjects.map((option) => option.path),
  ]
  const safeIndex = itemKeys.length === 0 ? -1 : Math.min(highlightedIndex, itemKeys.length - 1)
  const activeKey = safeIndex >= 0 ? (itemKeys[safeIndex] ?? null) : null
  const optionDomId = (key: string) => `${listboxId}-opt-${encodeURIComponent(key)}`

  function closeMenuAndFocusInput() {
    setOpenMenuPath(null)
    inputRef.current?.focus()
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
            setHighlightedByKey(false)
            setHighlightedIndex(0)
            setOpenMenuPath(null)
          }}
          onKeyDown={(event) =>
            handleNewSessionInputKeyDown(event, {
              itemKeys,
              activeKey,
              openMenuPath,
              onMoveHighlight: (delta) => {
                setHighlightedByKey(true)
                setHighlightedIndex(
                  (current) => (current + delta + itemKeys.length) % itemKeys.length,
                )
              },
              onSelectKey: (key) => {
                if (key === NEW_SESSION_CHAT_ITEM_ID) actions.startChat()
                else void actions.selectProject(key)
              },
              onCloseMenu: closeMenuAndFocusInput,
            })
          }
          onClose={close}
        />

        <NewSessionModalList
          listboxId={listboxId}
          optionDomId={optionDomId}
          projects={{ items: filteredProjects, hasMoreSessions }}
          selection={{
            activeKey,
            safeIndex,
            scrollActiveIntoView: highlightedByKey,
            onHighlightIndex: (index) => {
              setHighlightedByKey(false)
              setHighlightedIndex(index)
            },
          }}
          menu={{
            openPath: openMenuPath,
            onTogglePath: (path) => setOpenMenuPath((current) => (current === path ? null : path)),
            onClose: () => setOpenMenuPath(null),
            onEscapeClose: closeMenuAndFocusInput,
          }}
          chatOption={{
            visible: showChatOption,
            shortcutLabel: newChatShortcutLabel,
            onSelect: actions.startChat,
          }}
          rowActions={{
            onSelect: (path) => {
              void actions.selectProject(path)
            },
            onToggleFavorite: actions.toggleFavorite,
            onOpenInFinder: actions.openInFinder,
            onRename: actions.rename,
            onRemove: actions.remove,
          }}
        />

        <NewSessionModalFooter
          onAddProject={() => {
            void actions.addProject()
          }}
          onCloneRepository={openCloneRepositoryModal}
        />
      </div>
    </ModalDialog>
  )
}
