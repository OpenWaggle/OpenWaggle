import { ContentEditable } from '@lexical/react/LexicalContentEditable'
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary'
import { LexicalExtensionComposer } from '@lexical/react/LexicalExtensionComposer'
import { HistoryPlugin } from '@lexical/react/LexicalHistoryPlugin'
import { PlainTextPlugin } from '@lexical/react/LexicalPlainTextPlugin'
import { defineExtension, type LexicalEditor } from 'lexical'
import type { RefObject } from 'react'
import { cn } from '@/shared/lib/cn'
import { createRendererLogger } from '@/shared/lib/logger'
import { ChangeRequestMentionNode } from './nodes/ChangeRequestMentionNode'
import { FileMentionNode } from './nodes/FileMentionNode'
import { SkillMentionNode } from './nodes/SkillMentionNode'
import { AutoResizePlugin } from './plugins/AutoResizePlugin'
import { ComposerAutoFocusPlugin } from './plugins/ComposerAutoFocusPlugin'
import { EditablePlugin } from './plugins/EditablePlugin'
import { EditorRefPlugin } from './plugins/EditorRefPlugin'
import { KeyboardPlugin } from './plugins/KeyboardPlugin'
import { MentionTypeaheadPlugin } from './plugins/MentionTypeaheadPlugin'
import { PastePlugin } from './plugins/PastePlugin'
import { SlashCommandPlugin } from './plugins/SlashCommandPlugin'
import { SyncPlugin } from './plugins/SyncPlugin'

interface LexicalComposerEditorProps {
  onSubmit: (text: string) => void
  onSubmitInBackground?: (text: string) => void
  onEscape?: () => void
  disabled?: boolean
  placeholder: string
  editorRef: RefObject<LexicalEditor | null>
  checkAndConvertPaste: (pastedText: string, currentEditorText: string) => boolean
  onPaste?: (event: ClipboardEvent) => boolean
}

const logger = createRendererLogger('lexical-composer')

const EDITOR_THEME = {
  root: 'composer-lexical-root',
  paragraph: 'composer-lexical-paragraph m-0',
}

/**
 * The composer editor's configuration. It lives at module scope because
 * `LexicalExtensionComposer` builds a new editor whenever its extension changes identity.
 * The namespace stays `composer`: Lexical copies and pastes its own JSON between editors that
 * share one, which keeps mention chips intact when they move between composers.
 */
const COMPOSER_EDITOR_EXTENSION = defineExtension({
  name: '@openwaggle/composer',
  namespace: 'composer',
  theme: EDITOR_THEME,
  nodes: [FileMentionNode, SkillMentionNode, ChangeRequestMentionNode],
  onError: (error: Error) => {
    logger.error('Lexical editor error', { message: error.message })
  },
})

export function LexicalComposerEditor({
  onSubmit,
  onSubmitInBackground,
  onEscape,
  disabled,
  placeholder,
  editorRef,
  checkAndConvertPaste,
  onPaste,
}: LexicalComposerEditorProps) {
  return (
    // `contentEditable={null}`: PlainTextPlugin renders the editable root below, with its
    // placeholder, so the extension must not add a second, default one.
    <LexicalExtensionComposer extension={COMPOSER_EDITOR_EXTENSION} contentEditable={null}>
      <PlainTextPlugin
        contentEditable={
          <ContentEditable
            aria-label="Message input"
            aria-disabled={disabled}
            className={cn(
              'w-full min-h-6 resize-none bg-transparent text-sm text-text-primary',
              'focus:outline-none focus-visible:shadow-none',
              'disabled:opacity-50',
            )}
          />
        }
        placeholder={
          <div className="pointer-events-none absolute top-4 left-4 text-sm text-text-tertiary select-none chat-small:right-4 chat-short:top-2 chat-short:truncate">
            {placeholder}
          </div>
        }
        ErrorBoundary={LexicalErrorBoundary}
      />
      <HistoryPlugin />
      <ComposerAutoFocusPlugin />
      <EditablePlugin {...(disabled === undefined ? {} : { disabled })} />
      <KeyboardPlugin
        onSubmit={onSubmit}
        {...(onSubmitInBackground === undefined ? {} : { onSubmitInBackground })}
        {...(onEscape === undefined ? {} : { onEscape })}
      />
      <SyncPlugin />
      <SlashCommandPlugin />
      <AutoResizePlugin />
      <PastePlugin
        checkAndConvertPaste={checkAndConvertPaste}
        {...(onPaste === undefined ? {} : { onPaste })}
      />
      <MentionTypeaheadPlugin />
      <EditorRefPlugin editorRef={editorRef} />
    </LexicalExtensionComposer>
  )
}
