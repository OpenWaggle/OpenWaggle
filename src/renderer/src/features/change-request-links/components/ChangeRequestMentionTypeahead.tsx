import { useState } from 'react'
import { useChangeRequestMentions } from '../hooks/useChangeRequestMentions'
import { filterMentionCandidates, type MentionCandidate } from '../lib/change-request-mention-items'
import type { ChangeRequestMentionTypeaheadProps } from '../model/chunk-peers'
import { ChangeRequestMentionList } from './ChangeRequestMentionList'

/**
 * The `#` list, loaded the first time `#` is typed: the Session's linked requests and the
 * project's open ones, filtered by the number or word typed after `#`. The composer lends its
 * panel, keys and chip (`peers`).
 */
export function ChangeRequestMentionTypeahead({
  editor,
  match,
  position,
  projectPath,
  sessionId,
  onClose,
  peers,
}: ChangeRequestMentionTypeaheadProps) {
  const mentions = useChangeRequestMentions(projectPath, sessionId)
  const items = filterMentionCandidates(mentions.items, match.query)
  const [highlight, setHighlight] = useState({ query: match.query, index: 0 })
  // A new query starts at the top of what it matches.
  const highlightIndex =
    highlight.query === match.query ? Math.min(highlight.index, Math.max(items.length - 1, 0)) : 0
  const setHighlightIndex = (update: (index: number) => number) =>
    setHighlight({ query: match.query, index: update(highlightIndex) })

  const select = peers.useMentionSelection({
    editor,
    match,
    onClose,
    createNode: (item: MentionCandidate) =>
      peers.createMentionNode({
        url: item.url,
        number: item.number,
        title: item.title,
        state: item.state,
      }),
  })

  peers.useMentionKeyboard({
    editor,
    isOpen: true,
    suggestions: items,
    highlightIndex,
    setHighlightIndex,
    onSelect: select,
    onClose,
  })

  return (
    <ChangeRequestMentionList
      list={{ items, status: mentions.status, provider: mentions.provider, query: match.query }}
      highlightIndex={highlightIndex}
      position={position}
      Panel={peers.MentionPanel}
      onSelect={select}
      onClose={onClose}
    />
  )
}
