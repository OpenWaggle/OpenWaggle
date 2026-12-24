import { useEffect, useRef, useState } from 'react'
import { useChangeRequestMentions } from '../hooks/useChangeRequestMentions'
import { filterMentionCandidates, type MentionCandidate } from '../lib/change-request-mention-items'
import type { ChangeRequestMentionTypeaheadProps } from '../model/chunk-peers'
import { ChangeRequestMentionList } from './ChangeRequestMentionList'

/**
 * How long a bare `#` stays open before the host's list is read. A Markdown heading's `#` is
 * followed by a space within it and reads nothing; a character after `#` reads at once.
 */
const BARE_TRIGGER_READ_MS = 300

/** An Enter pressed while the list loaded, on the query it was pressed on. */
interface HeldEnter {
  readonly query: string
}

/** True once the `#` has stayed open `BARE_TRIGGER_READ_MS`. */
function useOpenedAWhile() {
  const [waited, setWaited] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), BARE_TRIGGER_READ_MS)
    return () => clearTimeout(timer)
  }, [])
  return waited
}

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
  const waited = useOpenedAWhile()
  const [held, setHeld] = useState<HeldEnter | null>(null)
  const answered = useRef<HeldEnter | null>(null)
  // Typing after Enter takes the wait back for good: that Enter was for the earlier query, and a
  // Backspace to it later must not answer it. Closing the list drops it with this component.
  if (held !== null && held.query !== match.query) setHeld(null)
  const read = match.query.length > 0 || waited || held !== null
  const mentions = useChangeRequestMentions(projectPath, sessionId, read)
  const loading = mentions.status.kind === 'loading'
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
    // While the list loads, Enter waits for it rather than sending a half-typed `#12`.
    ...(loading ? { holdEnter: () => setHeld({ query: match.query }) } : {}),
  })

  // The held Enter, once the list settled, is answered once: it picks what it would have picked,
  // or sends.
  const pick = items[highlightIndex]
  useEffect(() => {
    if (held === null || held.query !== match.query || loading || answered.current === held) return
    answered.current = held
    if (pick === undefined) peers.pressEnter(editor)
    else select(pick)
  }, [held, match.query, loading, pick, select, peers, editor])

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
