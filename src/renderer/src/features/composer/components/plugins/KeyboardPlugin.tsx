import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext'
import {
  $getRoot,
  $getSelection,
  $isRangeSelection,
  COMMAND_PRIORITY_NORMAL,
  KEY_DOWN_COMMAND,
  type PointType,
} from 'lexical'
import { useEffect, useEffectEvent } from 'react'
import { useComposerStore } from '@/features/composer/state/composer-store'
import { hasEnabledEscapeHandler } from '@/shared/hooks/useEscapeHotkey'
import { isRecalledHistoryEntry } from '../../lib/history-recall'
import { setEditorText } from '../../lib/lexical-utils'

function $isCaretAtEnd(anchor: PointType) {
  const lastDescendant = $getRoot().getLastDescendant()
  if (!lastDescendant) return true
  return (
    anchor.getNode() === lastDescendant && anchor.offset === lastDescendant.getTextContentSize()
  )
}

interface KeyboardPluginProps {
  onSubmit: (text: string) => void
  onSubmitInBackground?: (text: string) => void
  /** Escape not taken by a menu above the input (they register at higher priority). */
  onEscape?: () => void
}

function handleEnterKey(
  event: KeyboardEvent,
  readText: () => string,
  submit: (text: string) => void,
  submitInBackground: ((text: string) => void) | null,
) {
  if (event.key !== 'Enter') return false
  if (event.shiftKey && (event.metaKey || event.ctrlKey) && submitInBackground) {
    event.preventDefault()
    submitInBackground(readText())
    return true
  }
  if (!event.shiftKey) {
    event.preventDefault()
    submit(readText())
    return true
  }
  return false
}

export function KeyboardPlugin({ onSubmit, onSubmitInBackground, onEscape }: KeyboardPluginProps) {
  const [editor] = useLexicalComposerContext()
  const submit = useEffectEvent(onSubmit)
  const hasSubmitInBackground = onSubmitInBackground !== undefined
  const submitInBackground = useEffectEvent((text: string) => onSubmitInBackground?.(text))
  const hasEscape = onEscape !== undefined
  const cancelOnEscape = useEffectEvent(() => onEscape?.())

  useEffect(() => {
    return editor.registerCommand<KeyboardEvent>(
      KEY_DOWN_COMMAND,
      (event) => {
        if (
          handleEnterKey(
            event,
            () => editor.getEditorState().read(() => $getRoot().getTextContent()),
            submit,
            hasSubmitInBackground ? submitInBackground : null,
          )
        ) {
          return true
        }

        // A sheet, popover, or dialog that owns Escape through the shared stack goes first.
        if (event.key === 'Escape' && hasEscape && !hasEnabledEscapeHandler()) {
          event.preventDefault()
          cancelOnEscape()
          return true
        }

        // ArrowUp at position 0, or at the end of a recalled prompt nobody has touched, where the
        // recall left the caret → recall the previous prompt. A moved caret or an edit leaves
        // the arrows to the caret, as in any text field.
        if (event.key === 'ArrowUp') {
          const shouldNavigate = editor.getEditorState().read(() => {
            const selection = $getSelection()
            if (!$isRangeSelection(selection) || !selection.isCollapsed()) return false
            const anchor = selection.anchor
            if (anchor.offset === 0 && anchor.getNode() === $getRoot().getFirstDescendant()) {
              return true
            }
            return $isCaretAtEnd(anchor) && isRecalledHistoryEntry($getRoot().getTextContent())
          })

          if (shouldNavigate) {
            const currentInput = useComposerStore.getState().input
            const prev = useComposerStore.getState().historyUp(currentInput)
            if (prev !== null) {
              event.preventDefault()
              setEditorText(editor, prev)
              return true
            }
          }
        }

        // ArrowDown at the end → recall next prompt (or draft). A recall leaves the caret there.
        if (event.key === 'ArrowDown') {
          const shouldNavigate = editor.getEditorState().read(() => {
            const selection = $getSelection()
            return $isRangeSelection(selection) && selection.isCollapsed()
              ? $isCaretAtEnd(selection.anchor)
              : false
          })

          if (shouldNavigate) {
            const next = useComposerStore.getState().historyDown()
            if (next !== null) {
              event.preventDefault()
              setEditorText(editor, next)
              return true
            }
          }
        }

        return false
      },
      COMMAND_PRIORITY_NORMAL,
    )
  }, [editor, hasEscape, hasSubmitInBackground])

  return null
}
