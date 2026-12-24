import { Loader2 } from 'lucide-react'
import { type KeyboardEvent, type ReactNode, useId } from 'react'
import { usesAppleShortcuts } from '@/shared/lib/shortcut-display'
import { Button } from '@/shared/ui/Button'

/*
 * What the detail's two edit forms share: the title's in the header (`DetailEditForm`) and the
 * description's on its card (`DescriptionEditor`). Save is the filled button with its shortcut,
 * Cancel sits before it, and a refusal shows in the row.
 */

/** A filled accent button, as the page draws its main action. */
const SAVE_CLASS =
  'inline-flex items-center gap-1.5 rounded-md border border-transparent bg-accent-fill px-2.5 py-1.5 text-xs font-medium text-on-accent transition-colors hover:brightness-110'

/**
 * A form's keys: Escape cancels (and the page does not also leave the request), Mod+Enter saves.
 * A one-line field saves on Enter through the form's own submit.
 */
export function editFormKeyDown(save: () => void, cancel: () => void) {
  return (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      cancel()
      return
    }
    if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return
    event.preventDefault()
    save()
  }
}

/** The form's row of Cancel and Save, after `children` (a field that shares the row, or none). */
export function EditSaveRow({
  saving,
  ready,
  failure,
  onCancel,
  children,
}: {
  readonly saving: boolean
  readonly ready: boolean
  readonly failure: string | null
  readonly onCancel: () => void
  readonly children?: ReactNode
}) {
  const failureId = useId()
  return (
    <div className="flex min-w-0 shrink-0 flex-wrap items-center justify-end gap-2">
      {failure === null ? null : (
        <p
          id={failureId}
          role="alert"
          className="min-w-0 basis-full break-words text-xs text-error-text"
        >
          {failure}
        </p>
      )}
      {children}
      {/* One group: when the row is too narrow, both wrap under the field together. */}
      <div className="flex shrink-0 items-center gap-2">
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
    </div>
  )
}
