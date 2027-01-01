import { MessageSquarePlus } from 'lucide-react'
import { Fragment, useEffect, useRef } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import type { NewSessionProjectOption } from '../lib/new-session-projects'
import { NewSessionProjectRow, type NewSessionProjectRowActions } from './NewSessionProjectRow'

export const NEW_SESSION_CHAT_ITEM_ID = 'new-chat'

/**
 * The heading drawn above `items[index]` when it starts a group: Favorites, which lead the list,
 * then Projects for every other project. Each counts only the rows the search left.
 */
function groupHeading(items: readonly NewSessionProjectOption[], index: number) {
  const item = items[index]
  if (item === undefined) return null
  const previous = items[index - 1]
  if (previous !== undefined && previous.isFavorite === item.isFavorite) return null
  const count = items.filter((candidate) => candidate.isFavorite === item.isFavorite).length
  return `${item.isFavorite ? 'Favorites' : 'Projects'} (${count})`
}

function NoProjectChatOption({
  optionId,
  highlighted,
  shortcutLabel,
  onHighlight,
  onSelect,
}: {
  readonly optionId: string
  readonly highlighted: boolean
  readonly shortcutLabel: string | null
  readonly onHighlight: () => void
  readonly onSelect: () => void
}) {
  return (
    <Button
      id={optionId}
      role="option"
      aria-selected={highlighted}
      data-qa="new-session-chat-option"
      variant="unstyled"
      type="button"
      onMouseEnter={onHighlight}
      onClick={onSelect}
      className={cn(
        'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors',
        highlighted ? 'bg-bg-hover' : 'hover:bg-bg-hover',
      )}
    >
      <MessageSquarePlus aria-hidden="true" className="size-4 shrink-0 text-text-tertiary" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium text-sm text-text-primary">No project (New chat)</span>
        <span className="text-xs text-text-muted">Standalone chat folder</span>
      </span>
      {shortcutLabel ? (
        <span className="flex-none rounded border border-border-light bg-bg-tertiary px-1 py-0.5 font-mono text-xs text-text-muted leading-none">
          {shortcutLabel}
        </span>
      ) : null}
    </Button>
  )
}

export function NewSessionModalList({
  listboxId,
  optionDomId,
  projects,
  selection,
  menu,
  chatOption,
  rowActions,
}: {
  readonly listboxId: string
  readonly optionDomId: (key: string) => string
  readonly projects: {
    readonly items: readonly NewSessionProjectOption[]
    readonly hasMoreSessions: boolean
  }
  readonly selection: {
    readonly activeKey: string | null
    readonly safeIndex: number
    readonly scrollActiveIntoView: boolean
    readonly onHighlightIndex: (index: number) => void
  }
  readonly menu: {
    readonly openPath: string | null
    readonly onTogglePath: (path: string) => void
    readonly onClose: () => void
    readonly onEscapeClose: () => void
  }
  readonly chatOption: {
    readonly visible: boolean
    readonly shortcutLabel: string | null
    readonly onSelect: () => void
  }
  readonly rowActions: NewSessionProjectRowActions
}) {
  const listRef = useRef<HTMLDivElement>(null)
  const isEmpty = !chatOption.visible && projects.items.length === 0
  const activeOptionDomId = selection.activeKey === null ? null : optionDomId(selection.activeKey)

  useEffect(() => {
    if (!selection.scrollActiveIntoView || activeOptionDomId === null) return
    const target = listRef.current?.querySelector<HTMLElement>(
      `[id="${CSS.escape(activeOptionDomId)}"]`,
    )
    target?.scrollIntoView?.({ block: 'nearest' })
  }, [activeOptionDomId, selection.scrollActiveIntoView])

  return (
    <div
      ref={listRef}
      id={listboxId}
      role="listbox"
      aria-label="Projects"
      className="flex max-h-88 flex-col gap-0.5 overflow-y-auto p-1.5"
    >
      {chatOption.visible ? (
        <>
          <NoProjectChatOption
            optionId={optionDomId(NEW_SESSION_CHAT_ITEM_ID)}
            highlighted={selection.activeKey === NEW_SESSION_CHAT_ITEM_ID}
            shortcutLabel={chatOption.shortcutLabel}
            onHighlight={() => selection.onHighlightIndex(0)}
            onSelect={chatOption.onSelect}
          />
          {projects.items.length > 0 ? (
            <hr aria-hidden="true" className="my-1 border-border" />
          ) : null}
        </>
      ) : null}

      {projects.items.map((option, index) => {
        const flatIndex = chatOption.visible ? index + 1 : index
        const heading = groupHeading(projects.items, index)
        return (
          <Fragment key={option.path}>
            {heading === null ? null : (
              <div
                aria-hidden="true"
                className="px-2.5 pt-1 pb-0.5 font-semibold text-xs text-text-muted uppercase tracking-wider"
              >
                {heading}
              </div>
            )}
            <NewSessionProjectRow
              option={option}
              hasMoreSessions={projects.hasMoreSessions}
              selection={{
                optionId: optionDomId(option.path),
                highlighted: selection.safeIndex === flatIndex,
                onHighlight: () => selection.onHighlightIndex(flatIndex),
              }}
              menu={{
                open: menu.openPath === option.path,
                onToggle: () => menu.onTogglePath(option.path),
                onClose: menu.onClose,
                onEscapeClose: menu.onEscapeClose,
              }}
              actions={rowActions}
            />
          </Fragment>
        )
      })}

      {isEmpty ? (
        <div className="px-3 py-6 text-center text-xs text-text-muted">No matching projects.</div>
      ) : null}
    </div>
  )
}
