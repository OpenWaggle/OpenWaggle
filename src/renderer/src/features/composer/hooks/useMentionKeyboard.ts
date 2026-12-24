import { COMMAND_PRIORITY_HIGH, KEY_DOWN_COMMAND } from 'lexical'
import { useEffect } from 'react'
import type { MentionKeyboardInput as UseMentionKeyboardInput } from '@/features/change-request-links/model'

/** The open list's keys: arrows move, Enter and Tab pick (Enter waits for a loading list), Escape closes. */
export function useMentionKeyboard<Item>({
  editor,
  isOpen,
  suggestions,
  highlightIndex,
  setHighlightIndex,
  onSelect,
  onClose,
  holdEnter,
}: UseMentionKeyboardInput<Item>) {
  useEffect(() => {
    if (!isOpen) return

    return editor.registerCommand<KeyboardEvent>(
      KEY_DOWN_COMMAND,
      (event) =>
        handleMentionKeyDown({
          event,
          suggestions,
          highlightIndex,
          setHighlightIndex,
          onSelect,
          onClose,
          ...(holdEnter === undefined ? {} : { holdEnter }),
        }),
      COMMAND_PRIORITY_HIGH,
    )
  }, [editor, isOpen, suggestions, highlightIndex, setHighlightIndex, onSelect, onClose, holdEnter])
}

interface MentionKeyDownInput<Item> extends Omit<
  UseMentionKeyboardInput<Item>,
  'editor' | 'isOpen'
> {
  readonly event: KeyboardEvent
}

function handleMentionKeyDown<Item>({
  event,
  suggestions,
  highlightIndex,
  setHighlightIndex,
  onSelect,
  onClose,
  holdEnter,
}: MentionKeyDownInput<Item>) {
  if (event.key === 'ArrowDown') {
    return moveHighlight(event, setHighlightIndex, 1, suggestions.length)
  }
  if (event.key === 'ArrowUp') {
    return moveHighlight(event, setHighlightIndex, -1, suggestions.length)
  }
  const nothingToPick = suggestions[highlightIndex] === undefined
  if (event.key === 'Enter' && !event.shiftKey && holdEnter && nothingToPick) {
    event.preventDefault()
    holdEnter()
    return true
  }
  if (event.key === 'Enter' || event.key === 'Tab') {
    return selectHighlighted(event, suggestions[highlightIndex], onSelect)
  }
  if (event.key === 'Escape') return closeTypeahead(event, onClose)
  return false
}

function moveHighlight(
  event: KeyboardEvent,
  setHighlightIndex: UseMentionKeyboardInput<unknown>['setHighlightIndex'],
  delta: 1 | -1,
  itemCount: number,
) {
  if (itemCount === 0) return false
  event.preventDefault()
  setHighlightIndex((currentIndex) => (currentIndex + delta + itemCount) % itemCount)
  return true
}

/** With nothing to pick (an empty list, a failed one), Enter sends and Tab moves on. */
function selectHighlighted<Item>(
  event: KeyboardEvent,
  selected: Item | undefined,
  onSelect: (item: Item) => void,
) {
  if (selected === undefined) return false
  event.preventDefault()
  onSelect(selected)
  return true
}

function closeTypeahead(event: KeyboardEvent, onClose: () => void) {
  event.preventDefault()
  onClose()
  return true
}
