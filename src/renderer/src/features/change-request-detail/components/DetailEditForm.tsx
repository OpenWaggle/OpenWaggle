import type { ChangeRequestDetail } from '@shared/types/change-request-hosted'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import {
  changeRequestNumberText,
  getChangeRequestTerminology,
} from '@shared/utils/source-control-presentation'
import { Loader2 } from 'lucide-react'
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { useChangeRequestWrite } from '@/queries/change-request-page-writes'
import { usesAppleShortcuts } from '@/shared/lib/shortcut-display'
import { Button } from '@/shared/ui/Button'
import { TextInput } from '@/shared/ui/TextInput'
import { Textarea } from '@/shared/ui/Textarea'
import { writeFailure } from '../model/detail-actions'

/* Story 40: the request's title, description and base branch, edited in place in the header. */

/** The longest title the write channel takes. */
const MAX_TITLE_LENGTH = 1024
/** The longest description the write channel takes. */
const MAX_BODY_LENGTH = 65_536
const BODY_ROWS = 6

/** A filled accent button, as the page draws its main action. */
const SAVE_CLASS =
  'inline-flex items-center gap-1.5 rounded-md border border-transparent bg-accent-fill px-2.5 py-1.5 text-xs font-medium text-on-accent transition-colors hover:brightness-110'

interface EditedFields {
  readonly title: string
  readonly body: string
  readonly baseRef: string
}

/** Only the fields that changed, or null when none did. */
function changedFields(detail: ChangeRequestDetail, next: EditedFields) {
  const changes: { title?: string; body?: string; baseRef?: string } = {}
  if (next.title !== detail.title) changes.title = next.title
  if (next.body !== (detail.body ?? '')) changes.body = next.body
  if (next.baseRef !== detail.baseRef) changes.baseRef = next.baseRef
  return Object.keys(changes).length === 0 ? null : changes
}

function Field({
  id,
  label,
  children,
}: {
  readonly id: string
  readonly label: string
  readonly children: ReactNode
}) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-xs text-text-tertiary">
        {label}
      </label>
      {children}
    </div>
  )
}

export interface DetailEditFormProps {
  readonly page: ChangeRequestPageDetail
  /** The form closes: `saved` after a write the host took, or when nothing changed. */
  readonly onClose: (saved: boolean) => void
}

/**
 * Title, description and, while the request is open, its base branch. Save (Mod+Enter, or Enter
 * in a one-line field) writes only what changed; a refusal shows beside Save and keeps the text.
 * Escape and Cancel close without writing.
 */
export function DetailEditForm({ page, onClose }: DetailEditFormProps) {
  const { detail } = page
  const provider = detail.repository.provider
  const noun = getChangeRequestTerminology(provider).singular
  const ids = useId()
  const titleField = useRef<HTMLInputElement>(null)
  const { write } = useChangeRequestWrite(detail.url)
  const [title, setTitle] = useState(detail.title)
  const [body, setBody] = useState(detail.body ?? '')
  const [baseRef, setBaseRef] = useState(detail.baseRef)
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  // A merged or closed request merges nowhere: its base no longer changes.
  const baseEditable = detail.state === 'open' || detail.state === 'draft'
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
    const changes = changedFields(detail, { title: title.trim(), body, baseRef: baseRef.trim() })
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

  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      // The form owns this Escape: the page must not also leave the request.
      event.preventDefault()
      event.stopPropagation()
      onClose(false)
      return
    }
    if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return
    event.preventDefault()
    void save()
  }

  return (
    <form
      aria-label={`Edit ${noun} ${changeRequestNumberText(provider, detail.number)}`}
      className="min-w-0 flex-1 space-y-2.5"
      onKeyDown={onKeyDown}
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <Field id={`${ids}-title`} label="Title">
        <TextInput
          ref={titleField}
          id={`${ids}-title`}
          inputSize="sm"
          value={title}
          maxLength={MAX_TITLE_LENGTH}
          readOnly={saving}
          onChange={(event) => setTitle(event.target.value)}
        />
      </Field>
      <Field id={`${ids}-body`} label="Description">
        <Textarea
          id={`${ids}-body`}
          rows={BODY_ROWS}
          className="max-h-60"
          value={body}
          maxLength={MAX_BODY_LENGTH}
          readOnly={saving}
          placeholder="No description"
          onChange={(event) => setBody(event.target.value)}
        />
      </Field>
      {baseEditable ? (
        <Field id={`${ids}-base`} label={provider === 'gitlab' ? 'Target branch' : 'Base branch'}>
          <TextInput
            id={`${ids}-base`}
            inputSize="sm"
            monospace
            value={baseRef}
            readOnly={saving}
            spellCheck={false}
            onChange={(event) => setBaseRef(event.target.value)}
          />
        </Field>
      ) : null}
      <SaveRow saving={saving} ready={ready} failure={failure} onCancel={() => onClose(false)} />
    </form>
  )
}

function SaveRow({
  saving,
  ready,
  failure,
  onCancel,
}: {
  readonly saving: boolean
  readonly ready: boolean
  readonly failure: string | null
  readonly onCancel: () => void
}) {
  const failureId = useId()
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
      {failure === null ? null : (
        <p
          id={failureId}
          role="alert"
          className="min-w-0 flex-1 basis-48 break-words text-xs text-error-text"
        >
          {failure}
        </p>
      )}
      <Button variant="secondary" size="sm" onClick={onCancel}>
        Cancel
      </Button>
      <Button
        type="submit"
        variant="unstyled"
        className={SAVE_CLASS}
        disabled={!ready}
        aria-disabled={saving}
        aria-describedby={failure === null ? undefined : failureId}
        aria-keyshortcuts="Meta+Enter Control+Enter"
      >
        {saving ? (
          <Loader2
            className="size-3.5 animate-spin motion-reduce:animate-none"
            aria-hidden="true"
          />
        ) : null}
        {saving ? 'Saving…' : 'Save'}
        {saving ? null : (
          <span aria-hidden="true" className="font-normal opacity-70">
            {usesAppleShortcuts() ? '⌘↵' : 'Ctrl+Enter'}
          </span>
        )}
      </Button>
    </div>
  )
}
