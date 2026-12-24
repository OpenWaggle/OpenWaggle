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
  readonly onDone: () => void
}) {
  const rename = useChangeRequestSavedViewsStore((state) => state.rename)
  const [name, setName] = useState(view.name)
  const field = useRef<HTMLInputElement>(null)
  // Typing the new name is why the field opened.
  useEffect(() => field.current?.select(), [])
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (name.trim() !== '') rename(view.id, name)
        onDone()
      }}
    >
      <TextInput
        aria-label={`New name for ${view.name}`}
        inputSize="sm"
        value={name}
        maxLength={SAVED_VIEW_NAME_MAX}
        ref={field}
        onChange={(event) => setName(event.target.value)}
        onBlur={onDone}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return
          event.stopPropagation()
          onDone()
        }}
        className="h-6 w-40 text-xs"
      />
    </form>
  )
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
  const [menuOpen, setMenuOpen] = useState(false)
  const [renaming, setRenaming] = useState(false)
  if (renaming) return <RenameField view={view} onDone={() => setRenaming(false)} />
  const opened = openedView(view.query)
  return (
    <div
      className={cn(
        'flex h-6 max-w-full items-center rounded-md border text-xs',
        active ? 'border-accent/40 bg-bg-hover text-text-primary' : 'border-border-light',
      )}
    >
      <Button
        variant="unstyled"
        aria-pressed={active}
        title={view.name}
        onClick={() => openView(opened.tab, opened.choice)}
        className={cn(
          'flex h-full min-w-0 items-center gap-1 pr-1 pl-2',
          active ? 'text-text-primary' : 'text-text-secondary hover:text-text-primary',
        )}
      >
        <Bookmark aria-hidden="true" className="size-3 shrink-0" />
        <span className="max-w-40 truncate">{view.name}</span>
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
            className="flex h-full items-center px-1 text-text-tertiary hover:text-text-primary"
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
            setMenuOpen(false)
            remove(view.id)
            setRemovedView(view)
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
function RemovedLine({ view }: { readonly view: ChangeRequestSavedView }) {
  const save = useChangeRequestSavedViewsStore((state) => state.save)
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
          save(view.name, view.query)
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
 * Story 36's saved views, under the tabs: each opens its tab and filters, and the one matching
 * what is on screen shows as chosen. Nothing shows until a view is saved.
 */
export function PullRequestSavedViews() {
  const views = useChangeRequestSavedViewsStore((state) => state.views)
  const tab = usePullRequestsViewStore((state) => state.tab)
  const choice = usePullRequestsViewStore((state) => state.filters)
  const removed = usePullRequestsViewStore((state) => state.removedView)
  if (views.length === 0 && removed === null) return null
  const current = savedViewQuery(tab, choice)
  return (
    <div
      role="group"
      aria-label="Saved views"
      className="flex shrink-0 flex-wrap items-center gap-1.5 px-2.5 pt-2"
    >
      {views.map((view) => (
        <SavedView key={view.id} view={view} active={sameView(view.query, current)} />
      ))}
      {removed === null ? null : <RemovedLine view={removed} />}
    </div>
  )
}
