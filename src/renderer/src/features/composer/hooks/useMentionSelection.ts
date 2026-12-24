import { $createTextNode, $getSelection, $isRangeSelection, $isTextNode } from 'lexical'
import type { MentionSelectionInput as UseMentionSelectionInput } from '@/features/change-request-links/model'

/**
 * Returns the mention-commit handler: the trigger and its query become the item's chip, followed
 * by a space. Deliberately a plain function, not a useEffectEvent: the result is passed as a prop
 * to the dropdown (and to the keyboard hook), and useEffectEvent results must only be called from
 * Effects in the component that created them (react-doctor/rules-of-hooks).
 */
export function useMentionSelection<Item>({
  editor,
  match,
  onClose,
  createNode,
}: UseMentionSelectionInput<Item>) {
  return (item: Item) => {
    editor.update(() => {
      const selection = $getSelection()
      if (!$isRangeSelection(selection) || !match) return

      const anchorNode = selection.anchor.getNode()
      if (!$isTextNode(anchorNode)) return

      const textContent = anchorNode.getTextContent()
      const beforeTrigger = textContent.slice(0, match.startOffset)
      const afterQuery = textContent.slice(match.startOffset + 1 + match.query.length)
      const mentionNode = createNode(item)
      const trailingText = $createTextNode(`${afterQuery} `)

      anchorNode.setTextContent(beforeTrigger)
      anchorNode.insertAfter(mentionNode)
      mentionNode.insertAfter(trailingText)
      trailingText.select()
    })

    onClose()
    editor.focus()
  }
}
