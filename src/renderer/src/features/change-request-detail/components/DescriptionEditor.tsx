import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import { type RefObject, useLayoutEffect, useRef, useState } from 'react'
import { useChangeRequestWrite } from '@/queries/change-request-page-writes'
import { Textarea } from '@/shared/ui/Textarea'
import { writeFailure } from '../model/detail-actions'
import { composerKeyDown } from '@/shared/lib/composer-keys'
import { EditSaveRow } from './EditSaveRow'

/*
 * Story 40: the request's description, edited on its card in the conversation, where it is read
 * (as GitHub does). The header edits the title and base branch (`DetailEditForm`).
 */

/** The longest description the write channel takes. */
const MAX_BODY_LENGTH = 65_536
/** The fewest rows the field opens with. */
const MIN_ROWS = 6
/** The most of the tab's height the field opens at; past it, it scrolls or is dragged taller. */
const MOST_OF_TAB = 0.6

/**
 * Opens the field at the height of the text it holds, between `MIN_ROWS` rows and `MOST_OF_TAB`
 * of the tab, and focuses it with the caret before the text, without scrolling the tab or the
 * field away from the top.
 */
function useOpeningHeight(field: RefObject<HTMLTextAreaElement | null>) {
  useLayoutEffect(() => {
    const element = field.current
    if (element === null) return
    const tab = element.closest('[role="tabpanel"]')
    const border = element.offsetHeight - element.clientHeight
    const text = element.scrollHeight + border
    const most = tab === null ? text : tab.clientHeight * MOST_OF_TAB
    const height = Math.max(element.offsetHeight, Math.min(text, most))
    element.style.setProperty('height', `${String(Math.round(height))}px`)
    element.focus({ preventScroll: true })
    element.setSelectionRange(0, 0)
  }, [field])
}

export interface DescriptionEditorProps {
  readonly page: ChangeRequestPageDetail
  /** The editor closes: after a write the host took, when nothing changed, or on Cancel. */
  readonly onClose: () => void
}

/**
 * Save (Mod+Enter) writes the description alone, and only when it changed; a refusal shows
 * beside Save and keeps the text. Escape and Cancel close without writing, and wait while a write
 * runs. A done write shows
 * its request at once (`useChangeRequestWrite`), so the card reads the new text as it closes.
 */
export function DescriptionEditor({ page, onClose }: DescriptionEditorProps) {
  const { detail } = page
  const field = useRef<HTMLTextAreaElement>(null)
  useOpeningHeight(field)
  const { write } = useChangeRequestWrite(detail.url)
  const [body, setBody] = useState(detail.body ?? '')
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  // While a write runs it lands whatever the form shows: Cancel and Escape wait for its answer.
  const cancel = () => {
    if (!saving) onClose()
  }
  const save = async () => {
    if (saving) return
    if (body === (detail.body ?? '')) {
      onClose()
      return
    }
    setSaving(true)
    setFailure(null)
    try {
      const result = await write({ action: 'update', body })
      if (result.status === 'done') onClose()
      else setFailure(writeFailure(result))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form
      aria-label="Edit the description"
      className="flex min-w-0 flex-col gap-2"
      onKeyDown={composerKeyDown({ save: () => void save(), cancel })}
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <Textarea
        ref={field}
        aria-label="Description"
        rows={MIN_ROWS}
        resize="vertical"
        scrollbar="visible"
        value={body}
        maxLength={MAX_BODY_LENGTH}
        readOnly={saving}
        placeholder="No description"
        onChange={(event) => setBody(event.target.value)}
      />
      <EditSaveRow saving={saving} ready failure={failure} onCancel={cancel} />
    </form>
  )
}
