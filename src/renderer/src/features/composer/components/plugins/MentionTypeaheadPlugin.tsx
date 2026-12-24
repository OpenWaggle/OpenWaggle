import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext'
import type { FileSuggestion } from '@shared/types/composer'
import { KEY_DOWN_COMMAND } from 'lexical'
import { lazy, Suspense } from 'react'
import { loadSessionSummaryComponents } from '@/features/session-summary'
import type { ChangeRequestMentionPeers } from '@/features/change-request-links/model'
import { useChatStore } from '@/features/chat/state'
import { useComposerProjectPath } from '../../hooks/useComposerProjectPath'
import { useMentionDetection } from '../../hooks/useMentionDetection'
import { useMentionFileRoot } from '../../hooks/useMentionFileRoot'
import { useMentionKeyboard } from '../../hooks/useMentionKeyboard'
import { useMentionSelection } from '../../hooks/useMentionSelection'
import { useMentionSuggestions } from '../../hooks/useMentionSuggestions'
import { MentionTypeaheadDropdown } from '../mentions/MentionTypeaheadDropdown'
import { MentionTypeaheadPanel } from '../mentions/MentionTypeaheadPanel'
import { $createChangeRequestMentionNode } from '../nodes/ChangeRequestMentionNode'
import { $createFileMentionNode } from '../nodes/FileMentionNode'

// The `#` list loads the first time `#` is typed; the composer lends it its panel, keys and chip.
const ChangeRequestMentionTypeahead = lazy(() =>
  loadSessionSummaryComponents().then((chunk) => ({
    default: chunk.ChangeRequestMentionTypeahead,
  })),
)

const CHANGE_REQUEST_MENTION_PEERS: ChangeRequestMentionPeers = {
  MentionPanel: MentionTypeaheadPanel,
  useMentionKeyboard,
  useMentionSelection,
  createMentionNode: $createChangeRequestMentionNode,
  pressEnter: (editor) => {
    editor.dispatchCommand(KEY_DOWN_COMMAND, new KeyboardEvent('keydown', { key: 'Enter' }))
  },
}

function fileMentionNode(item: FileSuggestion) {
  return $createFileMentionNode(item.path, item.basename)
}

export function MentionTypeaheadPlugin() {
  const [editor] = useLexicalComposerContext()
  const fileRoot = useMentionFileRoot()
  // `#` lists the project's requests; a Chat has none, so `#` there is only text.
  const projectPath = useComposerProjectPath()
  const sessionId = useChatStore((state) => state.activeSessionId)
  const detection = useMentionDetection(editor)
  const fileMatch = detection.match?.trigger === '@' ? detection.match : null
  const suggestionState = useMentionSuggestions({
    projectPath: fileRoot,
    query: fileMatch?.query ?? null,
  })
  const isOpen = fileMatch !== null && suggestionState.suggestions.length > 0

  function handleClose() {
    detection.clearMatch()
    suggestionState.clearSuggestions()
  }

  const handleSelectMention = useMentionSelection({
    editor,
    match: fileMatch,
    onClose: handleClose,
    createNode: fileMentionNode,
  })

  useMentionKeyboard({
    editor,
    isOpen,
    suggestions: suggestionState.suggestions,
    highlightIndex: suggestionState.highlightIndex,
    setHighlightIndex: suggestionState.setHighlightIndex,
    onSelect: handleSelectMention,
    onClose: handleClose,
  })

  if (detection.match?.trigger === '#' && projectPath !== null) {
    return (
      <Suspense fallback={null}>
        <ChangeRequestMentionTypeahead
          editor={editor}
          match={detection.match}
          position={detection.position}
          projectPath={projectPath}
          sessionId={sessionId}
          onClose={detection.clearMatch}
          peers={CHANGE_REQUEST_MENTION_PEERS}
        />
      </Suspense>
    )
  }

  if (!isOpen) return null

  return (
    <MentionTypeaheadDropdown
      items={suggestionState.suggestions}
      highlightIndex={suggestionState.highlightIndex}
      position={detection.position}
      onSelect={handleSelectMention}
      onClose={handleClose}
    />
  )
}
