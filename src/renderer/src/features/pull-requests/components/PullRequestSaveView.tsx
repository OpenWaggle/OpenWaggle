import { BookmarkPlus } from 'lucide-react'
import { useId, useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'
import { TextInput } from '@/shared/ui/TextInput'
import { useProjects } from '../hooks/useProjects'
import {
  SAVED_VIEW_NAME_MAX,
  savedViewQuery,
  suggestedViewName,
} from '../lib/pull-request-saved-views'
import {
  MAX_CHANGE_REQUEST_SAVED_VIEWS,
  useChangeRequestSavedViewsStore,
} from '../state/change-request-saved-views-store'
import { usePullRequestsViewStore } from '../state/pull-requests-view-store'

function SaveViewForm({ onDone }: { readonly onDone: () => void }) {
  const tab = usePullRequestsViewStore((state) => state.tab)
  const choice = usePullRequestsViewStore((state) => state.filters)
  const setRemovedView = usePullRequestsViewStore((state) => state.setRemovedView)
  const save = useChangeRequestSavedViewsStore((state) => state.save)
  const full = useChangeRequestSavedViewsStore(
    (state) => state.views.length >= MAX_CHANGE_REQUEST_SAVED_VIEWS,
  )
  const projects = useProjects()
  const [name, setName] = useState(() => suggestedViewName(tab, choice, projects.label))
  const fieldId = useId()

  if (full) {
    return (
      <p role="status" className="px-3 py-2 text-xs text-text-secondary">
        You have {MAX_CHANGE_REQUEST_SAVED_VIEWS} saved views, the most the page keeps. Remove one
        to save this view.
      </p>
    )
  }
  return (
    <form
      className="flex flex-col gap-1.5 px-2 py-1"
      onSubmit={(event) => {
        event.preventDefault()
        if (save(name, savedViewQuery(tab, choice)) === null) return
        setRemovedView(null)
        onDone()
      }}
    >
      <label htmlFor={fieldId} className="px-1 pt-1 text-xs font-medium text-text-tertiary">
        Name of the saved view
      </label>
      <TextInput
        id={fieldId}
        inputSize="sm"
        value={name}
        maxLength={SAVED_VIEW_NAME_MAX}
        onChange={(event) => setName(event.target.value)}
        className="text-xs"
      />
      <p className="px-1 text-xs text-text-tertiary">
        It keeps this tab and its filters on this computer.
      </p>
      <div className="flex justify-end pb-1">
        <Button type="submit" variant="secondary" size="xs" disabled={name.trim() === ''}>
          Save view
        </Button>
      </div>
    </form>
  )
}

/** "Save view" at the end of the tabs: names the tab and filters on screen and keeps them. */
export function PullRequestSaveView() {
  const [open, setOpen] = useState(false)
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      placement="bottom-end"
      role="dialog"
      ariaLabel="Save view"
      className="w-72 py-1"
      trigger={
        <Button
          variant="ghost"
          size="icon-md"
          aria-label="Save view"
          title="Save view"
          data-save-view=""
          onClick={() => setOpen(!open)}
          className="size-7"
        >
          <BookmarkPlus aria-hidden="true" className="size-3.5" />
        </Button>
      }
    >
      {open ? <SaveViewForm onDone={() => setOpen(false)} /> : null}
    </Popover>
  )
}
