import { BookmarkPlus } from 'lucide-react'
import { useId, useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'
import { TextInput } from '@/shared/ui/TextInput'
import {
  buildIssueSavedViewQuery,
  ISSUE_SAVED_VIEW_NAME_MAX,
  suggestedIssueViewName,
} from '../lib/issue-saved-views'
import { MAX_ISSUE_SAVED_VIEWS, useIssueSavedViewsStore } from '../state/issue-saved-views-store'
import { useIssuesViewStore } from '../state/issues-view-store'

function SaveIssueViewForm({ onDone }: { readonly onDone: () => void }) {
  const view = useIssuesViewStore((state) => state.view)
  const listState = useIssuesViewStore((state) => state.state)
  const choice = useIssuesViewStore((state) => state.filters)
  const setRemovedView = useIssuesViewStore((state) => state.setRemovedView)
  const save = useIssueSavedViewsStore((state) => state.save)
  const full = useIssueSavedViewsStore((state) => state.views.length >= MAX_ISSUE_SAVED_VIEWS)
  const [name, setName] = useState(() => suggestedIssueViewName(view, listState, choice))
  const fieldId = useId()

  if (full) {
    return (
      <p role="status" className="px-3 py-2 text-xs text-text-secondary">
        You have {MAX_ISSUE_SAVED_VIEWS} saved views, the most this page keeps. Remove one to save
        this view.
      </p>
    )
  }

  return (
    <form
      className="flex flex-col gap-1.5 px-2 py-1"
      onSubmit={(event) => {
        event.preventDefault()
        if (save(name, buildIssueSavedViewQuery(view, listState, choice)) === null) return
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
        maxLength={ISSUE_SAVED_VIEW_NAME_MAX}
        onChange={(event) => setName(event.target.value)}
        className="text-xs"
      />
      <p className="px-1 text-xs text-text-tertiary">
        Saves this tab, state, and filters on this computer.
      </p>
      <div className="flex justify-end pb-1">
        <Button type="submit" variant="secondary" size="xs" disabled={name.trim() === ''}>
          Save view
        </Button>
      </div>
    </form>
  )
}

export function IssueSaveView() {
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
      {open ? <SaveIssueViewForm onDone={() => setOpen(false)} /> : null}
    </Popover>
  )
}
