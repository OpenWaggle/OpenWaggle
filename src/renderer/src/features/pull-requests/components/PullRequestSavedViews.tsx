import { Bookmark, ChevronDown, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'
import { TextInput } from '@/shared/ui/TextInput'
import {
  openedView,
  SAVED_VIEW_NAME_MAX,
  sameView,
  savedViewQuery,
} from '../lib/pull-request-saved-views'
import {
  type ChangeRequestSavedView,
  useChangeRequestSavedViewsStore,
} from '../state/change-request-saved-views-store'
import { usePullRequestsViewStore } from '../state/pull-requests-view-store'

function RenameField({
  view,
  onDone,
}: {
  readonly view: ChangeRequestSavedView
  /** `keyboard` when Enter or Escape ended it, so focus goes back to the view. */
  readonly onDone: (keyboard: boolean) => void
}) {
  const rename = useChangeRequestSavedViewsStore((state) => state.rename)
  const field = useRef<HTMLInputElement>(null)
  // Typing the new name is why the field opened.
  useEffect(() => {
    field.current?.focus()
    field.current?.select()
  }, [])
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        // The store keeps the old name for an empty one.
        rename(view.id, field.current?.value ?? view.name)
        onDone(true)
      }}
    >
      <TextInput
        aria-label={`New name for ${view.name}`}
        inputSize="sm"
        defaultValue={view.name}
        maxLength={SAVED_VIEW_NAME_MAX}
        ref={field}
        onBlur={() => onDone(false)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return
          event.stopPropagation()
          onDone(true)
        }}
        className="h-6 w-40 text-xs"
      />
    </form>
  )
}

/** Focuses the saved view after the one `nameButton` names, or else the tabs' Save view. */
function focusAfterRemoval(nameButton: HTMLElement | null) {
  const next = nameButton?.closest('[data-saved-view]')?.nextElementSibling
  const nextView = next?.matches('[data-saved-view]') ? next.querySelector('button') : null
  const page = nameButton?.closest('section')
  const saveView = page?.querySelector<HTMLElement>('[data-save-view]') ?? null
  ;(nextView ?? saveView)?.focus()
}

/** One saved view: its name opens it, its menu renames or removes it. */
function SavedView({
  view,
  active,
}: {
  readonly view: ChangeRequestSavedView
  readonly active: boolean
}) {
  const openView = usePullRequestsViewStore((state) => state.openView)
  const setRemovedView = usePullRequestsViewStore((state) => state.setRemovedView)
  const remove = useChangeRequestSavedViewsStore((state) => state.remove)
  const index = useChangeRequestSavedViewsStore((state) => state.views.indexOf(view))
  const [menuOpen, setMenuOpen] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const nameButton = useRef<HTMLButtonElement>(null)
  const refocus = useRef(false)
  useEffect(() => {
    if (renaming || !refocus.current) return
    refocus.current = false
    nameButton.current?.focus()
  }, [renaming])
  if (renaming) {
    const done = (keyboard: boolean) => {
      if (keyboard) refocus.current = true
      setRenaming(false)
    }
    return <RenameField view={view} onDone={done} />
  }
  const opened = openedView(view.query)
  return (
    <div
      data-saved-view=""
      className={cn(
        '-mb-px flex shrink-0 items-center border-b-2 text-sm whitespace-nowrap',
        active ? 'border-accent text-text-primary' : 'border-transparent text-text-tertiary',
      )}
    >
      <Button
        ref={nameButton}
        variant="unstyled"
        aria-pressed={active}
        title={view.name}
        onClick={() => openView(opened.tab, opened.choice)}
        className={cn(
          'flex min-w-0 items-center gap-1.5 py-2 pl-2',
          active ? 'text-text-primary' : 'hover:text-text-secondary',
        )}
      >
        <Bookmark aria-hidden="true" className="size-3.5 shrink-0" />
        {/* A saved view's name gives way to its icon where the list is narrow, as in the design. */}
        <span className="max-w-40 truncate @max-[20rem]/pr-tabs:hidden">{view.name}</span>
      </Button>
      <Popover
        open={menuOpen}
        onOpenChange={setMenuOpen}
        placement="bottom-end"
        role="menu"
        ariaLabel={`${view.name} options`}
        className="min-w-40 py-1"
        trigger={
          <Button
            variant="unstyled"
            aria-label={`${view.name} options`}
            onClick={() => setMenuOpen(!menuOpen)}
            className="flex items-center self-stretch px-1 text-text-tertiary hover:text-text-primary"
          >
            <ChevronDown aria-hidden="true" className="size-3" />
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
            // The view's buttons leave with it: focus goes on, to the next view or Save view.
            focusAfterRemoval(nameButton.current)
            setMenuOpen(false)
            remove(view.id)
            setRemovedView({ view, index })
          }}
          className="min-h-7 px-3"
        >
          Remove
        </Button>
      </Popover>
    </div>
  )
}

/** The line a removal leaves, with Undo: a removal asks nothing, so it can be taken back. */
function RemovedLine({
  view,
  index,
}: {
  readonly view: ChangeRequestSavedView
  readonly index: number
}) {
  const restore = useChangeRequestSavedViewsStore((state) => state.restore)
  const setRemovedView = usePullRequestsViewStore((state) => state.setRemovedView)
  return (
    <div
      role="status"
      className="flex w-full min-w-0 items-center gap-2 text-xs text-text-tertiary"
    >
      <span className="min-w-0 truncate" title={view.name}>
        Removed “{view.name}”.
      </span>
      <Button
        variant="link"
        size="none"
        className="shrink-0 text-xs"
        onClick={() => {
          restore(view, index)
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
        className="ml-auto"
      >
        <X aria-hidden="true" className="size-3" />
      </Button>
    </div>
  )
}

/**
 * Story 36's saved views, after the list tabs in the same strip as the design draws them: each
 * opens its tab and filters, and the one matching what is on screen shows as chosen. Nothing shows
 * until a view is saved.
 */
export function PullRequestSavedViews() {
  const views = useChangeRequestSavedViewsStore((state) => state.views)
  const tab = usePullRequestsViewStore((state) => state.tab)
  const choice = usePullRequestsViewStore((state) => state.filters)
  if (views.length === 0) return null
  const current = savedViewQuery(tab, choice)
  return (
    <div role="group" aria-label="Saved views" className="flex shrink-0 items-center gap-0.5">
      {views.map((view) => (
        <SavedView key={view.id} view={view} active={sameView(view.query, current)} />
      ))}
    </div>
  )
}

/** The line a removal leaves, under the tabs. Nothing shows while nothing was removed. */
export function PullRequestRemovedView() {
  const removed = usePullRequestsViewStore((state) => state.removedView)
  if (removed === null) return null
  return (
    <div className="flex shrink-0 px-2.5 pt-2">
      <RemovedLine view={removed.view} index={removed.index} />
    </div>
  )
}
