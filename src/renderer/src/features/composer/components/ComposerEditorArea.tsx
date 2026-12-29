import type { LexicalEditor } from 'lexical'
import type { RefObject } from 'react'
import { LexicalComposerEditor } from './LexicalComposerEditor'

interface ComposerEditorAreaProps {
  readonly onSubmit: (text?: string) => void
  readonly onSubmitInBackground?: (text?: string) => void
  /** Escape in the input, when the composer has something to back out of. */
  readonly onEscape?: () => void
  readonly disabled?: boolean
  readonly placeholder: string
  readonly editorRef: RefObject<LexicalEditor | null>
  readonly checkAndConvertPaste: (pastedText: string, currentEditorText: string) => boolean
  readonly onPaste?: (event: ClipboardEvent) => boolean
}

export function ComposerEditorArea({
  onSubmit,
  onSubmitInBackground,
  onEscape,
  disabled,
  placeholder,
  editorRef,
  checkAndConvertPaste,
  onPaste,
}: ComposerEditorAreaProps) {
  return (
    <div className="relative px-4 py-4 chat-short:py-2">
      <LexicalComposerEditor
        onSubmit={onSubmit}
        {...(onSubmitInBackground === undefined ? {} : { onSubmitInBackground })}
        {...(onEscape === undefined ? {} : { onEscape })}
        {...(disabled === undefined ? {} : { disabled })}
        placeholder={placeholder}
        editorRef={editorRef}
        checkAndConvertPaste={checkAndConvertPaste}
        {...(onPaste === undefined ? {} : { onPaste })}
      />
    </div>
  )
}

/**
 * A Chat has no project to run Waggle in, and `@` finds files in its folder once it has one: a new
 * Chat's folder is made with its first message (ADR 0076).
 */
export function defaultComposerPlaceholder(
  isLoading: boolean,
  offers: { readonly waggle: boolean; readonly files: boolean },
) {
  const commands = offers.waggle ? '/ skills & Waggle' : '/ skills'
  const hint = offers.files ? `${commands} · @ files` : commands
  return `${isLoading ? 'Add a message' : 'Ask anything'} · ${hint}`
}
