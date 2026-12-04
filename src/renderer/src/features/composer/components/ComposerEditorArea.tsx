import type { LexicalEditor } from 'lexical'
import type { RefObject } from 'react'
import { LexicalComposerEditor } from './LexicalComposerEditor'

interface ComposerEditorAreaProps {
  readonly onSubmit: (text?: string) => void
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
  onEscape,
  disabled,
  placeholder,
  editorRef,
  checkAndConvertPaste,
  onPaste,
}: ComposerEditorAreaProps) {
  return (
    <div className="relative px-4 py-4">
      <LexicalComposerEditor
        onSubmit={onSubmit}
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

/** A Chat has no project files to mention (ADR 0075), so its hint leaves `@ files` out. */
export function defaultComposerPlaceholder(isLoading: boolean, inChat: boolean) {
  const hint = inChat ? '/ skills & Waggle' : '/ skills & Waggle · @ files'
  return `${isLoading ? 'Add a message' : 'Ask anything'} · ${hint}`
}
