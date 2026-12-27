import type { ChangeRequestDetail } from '@shared/types/change-request-hosted'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import {
  changeRequestNumberText,
  getChangeRequestTerminology,
} from '@shared/utils/source-control-presentation'
import { useEffect, useId, useRef, useState } from 'react'
import { useChangeRequestWrite } from '@/queries/change-request-page-writes'
import { TextInput } from '@/shared/ui/TextInput'
import { writeFailure } from '../model/detail-actions'
import { BASE_BRANCH_LABEL } from '../model/detail-words'
import { composerKeyDown } from '@/shared/lib/composer-keys'
import { EditSaveRow } from './EditSaveRow'

/*
 * Story 40: the request's title and, while it is open and the host can move it, its base branch,
 * edited in the title's
 * place in the header. The description is edited on its card in the conversation
 * (`DescriptionEditor`), where it is read.
 */

/** The longest title the write channel takes. */
const MAX_TITLE_LENGTH = 1024

/** Only the fields that changed, or null when none did. */
function changedFields(detail: ChangeRequestDetail, title: string, baseRef: string) {
  const changes: { title?: string; baseRef?: string } = {}
  if (title !== detail.title) changes.title = title
  if (baseRef !== detail.baseRef) changes.baseRef = baseRef
  return Object.keys(changes).length === 0 ? null : changes
}

export interface DetailEditFormProps {
  readonly page: ChangeRequestPageDetail
  /** The title's height before Edit: the title field's row keeps it, so the facts stay put. */
  readonly titleHeight: number | null
  /** The form closes: `saved` after a write the host took, or when nothing changed. */
  readonly onClose: (saved: boolean) => void
}

/**
 * Save (Mod+Enter, or Enter in a field) writes only what changed; a refusal shows beside Save and
 * keeps the text. Escape and Cancel close without writing. Where the base cannot change, Cancel
 * and Save share the title's row, so the header keeps its height.
 */
export function DetailEditForm({ page, titleHeight, onClose }: DetailEditFormProps) {
  const { detail } = page
  const provider = detail.repository.provider
  const noun = getChangeRequestTerminology(provider).singular
  const ids = useId()
  const titleField = useRef<HTMLInputElement>(null)
  const { write } = useChangeRequestWrite(detail.url)
  const [title, setTitle] = useState(detail.title)
  const [baseRef, setBaseRef] = useState(detail.baseRef)
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  // A merged or closed request merges nowhere: its base no longer changes. A host without
  // `editBase` edits the title only.
  const baseEditable =
    page.capabilities.editBase && (detail.state === 'open' || detail.state === 'draft')
  const ready = title.trim() !== '' && baseRef.trim() !== ''

  // The caret starts at the title's beginning, so a title longer than the field shows its start.
  useEffect(() => {
    const field = titleField.current
    if (field === null) return
    field.focus()
    field.setSelectionRange(0, 0)
    field.scrollLeft = 0
  }, [])

  const save = async () => {
    if (!ready || saving) return
    const changes = changedFields(detail, title.trim(), baseRef.trim())
    if (changes === null) {
      onClose(true)
      return
    }
    setSaving(true)
    setFailure(null)
    try {
      const result = await write({ action: 'update', ...changes })
      if (result.status === 'done') onClose(true)
      else setFailure(writeFailure(result))
    } finally {
      setSaving(false)
    }
  }

  const titleInput = (
    <TextInput
      ref={titleField}
      aria-label="Title"
      inputSize="sm"
      // Beside Cancel and Save, it keeps 16rem: on a narrow header the buttons wrap under it.
      className="min-w-0 flex-1 basis-64"
      value={title}
      maxLength={MAX_TITLE_LENGTH}
      readOnly={saving}
      onChange={(event) => setTitle(event.target.value)}
    />
  )
  // While a write runs it lands whatever the form shows: Cancel and Escape wait for its answer.
  const cancel = () => {
    if (!saving) onClose(false)
  }
  const row = { saving, ready, failure, onCancel: cancel }
  return (
    <form
      aria-label={`Edit ${noun} ${changeRequestNumberText(provider, detail.number)}`}
      className="flex min-w-0 flex-1 flex-col gap-2"
      style={titleHeight === null ? undefined : { minHeight: titleHeight }}
      onKeyDown={composerKeyDown({ save: () => void save(), cancel })}
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      {baseEditable ? (
        <>
          <div className="flex min-w-0">{titleInput}</div>
          <EditSaveRow {...row}>
            <div className="flex min-w-0 flex-1 basis-40 items-center gap-2">
              <label htmlFor={`${ids}-base`} className="shrink-0 text-xs text-text-tertiary">
                {BASE_BRANCH_LABEL[provider]}
              </label>
              <TextInput
                id={`${ids}-base`}
                inputSize="sm"
                monospace
                // Shares the row with Cancel and Save: it gives way rather than wrap them.
                className="min-w-0 flex-1"
                value={baseRef}
                readOnly={saving}
                spellCheck={false}
                onChange={(event) => setBaseRef(event.target.value)}
              />
            </div>
          </EditSaveRow>
        </>
      ) : (
        <EditSaveRow {...row}>{titleInput}</EditSaveRow>
      )}
    </form>
  )
}
