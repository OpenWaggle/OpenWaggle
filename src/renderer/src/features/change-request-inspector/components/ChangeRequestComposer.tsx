import type { ChangeRequestWriteResult } from '@shared/types/change-request-write'
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { Textarea } from '@/shared/ui/Textarea'
import { FILLED_ACTION_CLASS, WriteError, writeFailureMessage } from './change-request-write-parts'

/** The field's rows before the person resizes it. */
const FIELD_ROWS = 3

export interface ComposerWords {
  /** Names the field for a screen reader ("Comment on this pull request"). */
  readonly label: string
  readonly placeholder: string
  /** The action's word ("Comment", "Reply", "Save") and what it says while it runs. */
  readonly submit: string
  readonly pending: string
}

interface ComposerProps {
  readonly words: ComposerWords
  readonly initialText?: string
  /** Takes focus when it opens (a reply or an edit the person asked for). */
  readonly focusOnOpen?: boolean
  readonly write: (body: string) => Promise<ChangeRequestWriteResult>
  /** After the write went through; the field is emptied first. */
  readonly onDone?: () => void
  /** Shows Cancel; Escape in the field calls it too. */
  readonly onCancel?: () => void
}

function isModEnter(event: KeyboardEvent<HTMLTextAreaElement>) {
  return event.key === 'Enter' && (event.metaKey || event.ctrlKey)
}

/**
 * A comment, reply or edit field and its action. Enter adds a line; Mod+Enter sends. A refused or
 * failed write shows its sentence under the field and keeps the text; a cancelled one says nothing.
 */
export function ChangeRequestComposer(props: ComposerProps) {
  const [text, setText] = useState(props.initialText ?? '')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const errorId = useId()
  const field = useRef<HTMLTextAreaElement>(null)
  const focusOnOpen = props.focusOnOpen === true
  useEffect(() => {
    const element = field.current
    if (!focusOnOpen || element === null) return
    element.focus()
    // An edit opens on the comment's text: the caret goes after it, where a person adds to it.
    element.setSelectionRange(element.value.length, element.value.length)
  }, [focusOnOpen])
  const empty = text.trim().length === 0
  const send = async () => {
    if (empty || pending) return
    setPending(true)
    setError(null)
    let result: ChangeRequestWriteResult
    try {
      result = await props.write(text)
    } finally {
      setPending(false)
    }
    if (result.status === 'done') {
      setText('')
      props.onDone?.()
      return
    }
    setError(writeFailureMessage(result))
  }
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return
    if (isModEnter(event)) {
      event.preventDefault()
      void send()
      return
    }
    if (event.key !== 'Escape' || props.onCancel === undefined) return
    // The field's own Escape: the pane or page around it keeps its place.
    event.preventDefault()
    event.stopPropagation()
    props.onCancel()
  }
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Textarea
        ref={field}
        aria-label={props.words.label}
        aria-invalid={error === null ? undefined : true}
        aria-describedby={error === null ? undefined : errorId}
        placeholder={props.words.placeholder}
        rows={FIELD_ROWS}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
        className="min-h-16"
      />
      {error === null ? null : <WriteError id={errorId} message={error} />}
      <div className="flex items-center justify-end gap-1.5">
        {props.onCancel === undefined ? null : (
          <Button variant="ghost" size="sm" onClick={props.onCancel}>
            Cancel
          </Button>
        )}
        <Button
          variant="unstyled"
          aria-disabled={empty || pending}
          className={FILLED_ACTION_CLASS}
          onClick={() => void send()}
        >
          {pending ? props.words.pending : props.words.submit}
        </Button>
      </div>
    </div>
  )
}
