import { useComposerStore } from '../state/composer-store'

/**
 * The editor holds the prompt history entry at the current position, as recalled: the text is that
 * entry. Together with the caret still at the end, where a recall leaves it, this is a recall the
 * person has not touched, so Up and Down keep walking the history.
 */
export function isRecalledHistoryEntry(text: string) {
  const { promptHistory, historyIndex } = useComposerStore.getState()
  return historyIndex < promptHistory.length && text === promptHistory[historyIndex]
}
