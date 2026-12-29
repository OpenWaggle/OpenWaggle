import { MessageSquarePlus } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import type { NewSessionProjectOption } from '../lib/new-session-projects'
import { NewSessionProjectRow, type NewSessionProjectRowActions } from './NewSessionProjectRow'

export const NEW_SESSION_CHAT_ITEM_ID = 'new-chat'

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
    <div
      id={optionId}
      role="option"
      aria-selected={highlighted}
      data-qa="new-session-chat-option"
      onMouseEnter={onHighlight}
      className={cn(
        'rounded-lg transition-colors',
        highlighted ? 'bg-bg-hover' : 'hover:bg-bg-hover',
      )}
    >
      <Button
        variant="unstyled"
        type="button"
        onClick={onSelect}
        className="flex w-full items-center gap-2.5 px-2.5 py-2 text-left"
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
    </div>
  )
}

export function NewSessionModalList({
  listboxId,
  optionDomId,
  showChatOption,
  filteredProjects,
  selection,
  menu,
  chatOption,
  rowActions,
}: {
  readonly listboxId: string
  readonly optionDomId: (key: string) => string
  readonly showChatOption: boolean
  readonly filteredProjects: readonly NewSessionProjectOption[]
  readonly selection: {
    readonly activeKey: string | null
    readonly safeIndex: number
    readonly onHighlightIndex: (index: number) => void
  }
  readonly menu: {
    readonly openPath: string | null
    readonly onTogglePath: (path: string) => void
    readonly onClose: () => void
  }
  readonly chatOption: {
    readonly shortcutLabel: string | null
    readonly onSelect: () => void
  }
  readonly rowActions: NewSessionProjectRowActions
}) {
  const isEmpty = !showChatOption && filteredProjects.length === 0
  return (
    <div
      id={listboxId}
      role="listbox"
      aria-label="Projects"
      className="flex max-h-88 flex-col gap-0.5 overflow-y-auto p-1.5"
    >
      {showChatOption ? (
        <>
          <NoProjectChatOption
            optionId={optionDomId(NEW_SESSION_CHAT_ITEM_ID)}
            highlighted={selection.activeKey === NEW_SESSION_CHAT_ITEM_ID}
            shortcutLabel={chatOption.shortcutLabel}
            onHighlight={() => selection.onHighlightIndex(0)}
            onSelect={chatOption.onSelect}
          />
          {filteredProjects.length > 0 ? <hr className="my-1 border-border" /> : null}
        </>
      ) : null}

      {filteredProjects.length > 0 ? (
        <div className="px-2.5 pt-1 pb-0.5 font-semibold text-xs text-text-muted uppercase tracking-wider">
          {`Projects (${filteredProjects.length})`}
        </div>
      ) : null}

      {filteredProjects.map((option, index) => {
        const flatIndex = showChatOption ? index + 1 : index
        return (
          <NewSessionProjectRow
            key={option.path}
            option={option}
            selection={{
              optionId: optionDomId(option.path),
              highlighted: selection.safeIndex === flatIndex,
              onHighlight: () => selection.onHighlightIndex(flatIndex),
            }}
            menu={{
              open: menu.openPath === option.path,
              onToggle: () => menu.onTogglePath(option.path),
              onClose: menu.onClose,
            }}
            actions={rowActions}
          />
        )
      })}

      {isEmpty ? (
        <div className="px-3 py-6 text-center text-xs text-text-muted">No matching projects.</div>
      ) : null}
    </div>
  )
}
