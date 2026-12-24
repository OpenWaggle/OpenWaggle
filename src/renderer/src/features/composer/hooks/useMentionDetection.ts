import {
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  $isRootNode,
  $isTextNode,
  type LexicalEditor,
  type LexicalNode,
} from 'lexical'
import { useEffect, useState } from 'react'
import { findChangeRequestMatch, findMentionMatch, type MentionMatch } from '../lib/mention-match'

const DROPDOWN_GAP_PX = 4

export function useMentionDetection(editor: LexicalEditor) {
  const [match, setMatch] = useState<MentionMatch | null>(null)
  const [position, setPosition] = useState({ top: 0, left: 0 })

  useEffect(() => {
    return editor.registerUpdateListener(({ editorState }) => {
      editorState.read(() => {
        setMatch(readMentionMatch())
      })
      requestAnimationFrame(() => updateDropdownPosition(setPosition))
    })
  }, [editor])

  return {
    match,
    position,
    clearMatch: () => setMatch(null),
  }
}

/** The editor's text before `node`, blocks separated by a line break. */
function $textBefore(node: LexicalNode) {
  let text = ''
  for (let current: LexicalNode | null = node; current && !$isRootNode(current);) {
    for (let sibling = current.getPreviousSibling(); sibling;) {
      const block = $isElementNode(sibling) && !sibling.isInline()
      text = `${sibling.getTextContent()}${block ? '\n' : ''}${text}`
      sibling = sibling.getPreviousSibling()
    }
    current = current.getParent()
  }
  return text
}

function readMentionMatch() {
  const selection = $getSelection()
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return null

  const anchor = selection.anchor
  const anchorNode = anchor.getNode()
  if (!$isTextNode(anchorNode)) return null

  const text = anchorNode.getTextContent()
  return (
    findMentionMatch(text, anchor.offset) ??
    findChangeRequestMatch(
      text,
      anchor.offset,
      () => $textBefore(anchorNode) + text.slice(0, anchor.offset),
    )
  )
}

function updateDropdownPosition(setPosition: (position: { top: number; left: number }) => void) {
  const windowSelection = window.getSelection()
  if (!windowSelection || windowSelection.rangeCount === 0) return

  const range = windowSelection.getRangeAt(0)
  if (typeof range.getBoundingClientRect !== 'function') return

  const rect = range.getBoundingClientRect()
  if (rect.top > 0) setPosition({ top: rect.top - DROPDOWN_GAP_PX, left: rect.left })
}
