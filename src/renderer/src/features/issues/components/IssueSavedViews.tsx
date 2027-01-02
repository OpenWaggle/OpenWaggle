import { Bookmark, Ellipsis, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'
import { TextInput } from '@/shared/ui/TextInput'
import {
  buildIssueSavedViewQuery,
  ISSUE_SAVED_VIEW_NAME_MAX,
  openIssueSavedView,
  sameIssueSavedView,
} from '../lib/issue-saved-views'
import { type IssueSavedView, useIssueSavedViewsStore } from '../state/issue-saved-views-store'
import { useIssuesViewStore } from '../state/issues-view-store'

function SavedViewRenameInput({
  view,
  onCommit,
}: {
  readonly view: IssueSavedView
  readonly onCommit: (refocusTrigger: boolean) => void
}) {
  const rename = useIssueSavedViewsStore((state) => state.rename)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        rename(view.id, inputRef.current?.value ?? view.name)
        onCommit(true)
      }}
    >
      <TextInput
        ref={inputRef}
        aria-label={`New name for ${view.name}`}
        inputSize="sm"
        defaultValue={view.name}
        maxLength={ISSUE_SAVED_VIEW_NAME_MAX}
        onBlur={() => onCommit(false)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return
          event.stopPropagation()
          onCommit(true)
        }}
        className="h-6 w-40 text-xs"
      />
    </form>
  )
}

function focusAfterRemoval(nameButton: HTMLElement | null) {
  const pill = nameButton?.closest('[data-saved-view]')
  const next = pill?.nextElementSibling
  const prev = pill?.previousElementSibling
  const nextView = next?.matches('[data-saved-view]') ? next.querySelector('button') : null
  const prevView = prev?.matches('[data-saved-view]') ? prev.querySelector('button') : null
  const section = nameButton?.closest('section')
  const saveView = section?.querySelector<HTMLElement>('[data-save-view]') ?? null
  ;(nextView ?? prevView ?? saveView)?.focus()
}

function SavedIssueViewPill({
  view,
  index,
  active,
}: {
  readonly view: IssueSavedView
  readonly index: number
  readonly active: boolean
}) {
  const openSavedView = useIssuesViewStore((state) => state.openSavedView)
  const setRemovedView = useIssuesViewStore((state) => state.setRemovedView)
  const remove = useIssueSavedViewsStore((state) => state.remove)
  const [menuOpen, setMenuOpen] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const pillRef = useRef<HTMLButtonElement>(null)

  if (renaming) {
    return (
      <SavedViewRenameInput
        view={view}
        onCommit={(refocus) => {
          setRenaming(false)
          if (refocus) window.queueMicrotask(() => pillRef.current?.focus())
        }}
      />
    )
  }

  const preset = openIssueSavedView(view.query)

  return (
    <span
      data-saved-view=""
      className={cn(
        '-mb-px inline-flex shrink-0 items-center border-b-2 text-sm whitespace-nowrap',
        active ? 'border-accent text-text-primary' : 'border-transparent text-text-tertiary',
      )}
    >
      <Button
        ref={pillRef}
        variant="unstyled"
        aria-pressed={active}
        title={view.name}
        onClick={() => openSavedView(preset.view, preset.state, preset.choice)}
        className={cn(
          'inline-flex min-w-0 items-center gap-1.5 py-2 pr-1 pl-2',
          active ? 'text-text-primary' : 'hover:text-text-secondary',
        )}
      >
        <Bookmark aria-hidden="true" className="size-3.5 shrink-0" />
        {/* A saved view's name gives way to its icon where the list is narrow, as in the design. */}
        <span className="max-w-36 truncate @max-[20rem]/issue-tabs:hidden">{view.name}</span>
      </Button>
      <Popover
        open={menuOpen}
        onOpenChange={setMenuOpen}
        placement="bottom-end"
        role="menu"
        ariaLabel={`${view.name} options`}
        className="min-w-36 py-1"
        trigger={
          <Button
            variant="unstyled"
            aria-label={`${view.name} options`}
            onClick={() => setMenuOpen(!menuOpen)}
            className="inline-flex items-center self-stretch px-1 text-text-tertiary hover:text-text-primary"
          >
            <Ellipsis aria-hidden="true" className="size-3" />
          </Button>
        }
      >
        <Button
          variant="row"
          size="xs"
          radius="none"
          role="menuitem"
          onClick={() => {
            setMenuOpen(false)
            setRenaming(true)
          }}
          className="min-h-7 px-3"
        >
          Rename
        </Button>
        <Button
          variant="row"
          size="xs"
          radius="none"
          role="menuitem"
          onClick={() => {
            setMenuOpen(false)
            focusAfterRemoval(pillRef.current)
            remove(view.id)
            setRemovedView({ view, index })
          }}
          className="min-h-7 px-3"
        >
          Remove
        </Button>
      </Popover>
    </span>
  )
}

/** Saved views, after the list tabs in the same strip as the design draws them. */
export function IssueSavedViews() {
  const views = useIssueSavedViewsStore((state) => state.views)
  const view = useIssuesViewStore((state) => state.view)
  const listState = useIssuesViewStore((state) => state.state)
  const choice = useIssuesViewStore((state) => state.filters)
  if (views.length === 0) return null
  const activeQuery = buildIssueSavedViewQuery(view, listState, choice)
  return (
    <div role="group" aria-label="Saved views" className="flex shrink-0 items-center gap-0.5">
      {views.map((entry, idx) => (
        <SavedIssueViewPill
          key={entry.id}
          view={entry}
          index={idx}
          active={sameIssueSavedView(entry.query, activeQuery)}
        />
      ))}
    </div>
  )
}

/** The line a removal leaves, under the tabs, until it is undone or dismissed. */
export function IssueRemovedView() {
  const restore = useIssueSavedViewsStore((state) => state.restore)
  const removed = useIssuesViewStore((state) => state.removedView)
  const setRemovedView = useIssuesViewStore((state) => state.setRemovedView)
  if (removed === null) return null
  return (
    <div className="flex shrink-0 px-2.5 pt-2">
      <div
        role="status"
        className="flex w-full min-w-0 items-center gap-2 text-xs text-text-tertiary"
      >
        <span className="min-w-0 truncate" title={removed.view.name}>
          Removed “{removed.view.name}”.
        </span>
        <Button
          variant="link"
          size="none"
          className="shrink-0 text-xs"
          onClick={() => {
            restore(removed.view, removed.index)
            setRemovedView(null)
          }}
        >
          Undo
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Dismiss"
          onClick={() => setRemovedView(null)}
          className="ml-auto shrink-0"
        >
          <X aria-hidden="true" className="size-3" />
        </Button>
      </div>
    </div>
  )
}
