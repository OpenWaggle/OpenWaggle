import { $getRoot, $isElementNode, type LexicalEditor } from 'lexical'
import { loadSessionSummaryComponents } from '@/features/session-summary'
import { draftMaterializationGeneration, useChatStore } from '@/features/chat/state'
import { rendererQueryClient } from '@/queries/query-client'
import { createRendererLogger } from '@/shared/lib/logger'
import { $isChangeRequestMentionNode } from '../components/nodes/ChangeRequestMentionNode'

const logger = createRendererLogger('change-request-mentions')

/** The web addresses of the `#` chips in the editor (a chip's text is its address), each once. */
export function mentionedChangeRequestUrls(editor: LexicalEditor | null) {
  if (editor === null) return []
  const urls = editor.getEditorState().read(() =>
    $getRoot()
      .getChildren()
      .flatMap((block) => ($isElementNode(block) ? block.getChildren() : []))
      .flatMap((node) => ($isChangeRequestMentionNode(node) ? [node.getTextContent()] : [])),
  )
  return [...new Set(urls)]
}

/**
 * Links the requests a message mentions to the Session it went to, once the send is delivered.
 * Read at send: the Session the composer showed, or none for a first message, whose new Session
 * is the one the window shows unless the person moved elsewhere since. A Parallel Waggle
 * (`shownOnly`) starts Sessions of its own and becomes none: its mentions link to the
 * Session the composer showed, and to nothing from a new-session composer. The linking itself
 * loads only when a message mentions a request.
 */
export function linkMentionedChangeRequests(
  urls: readonly string[],
  delivered: Promise<boolean>,
  { shownOnly = false }: { readonly shownOnly?: boolean } = {},
) {
  if (urls.length === 0) return
  const sentTo = useChatStore.getState().activeSessionId
  const generation = draftMaterializationGeneration()
  const deliveredTo = () => {
    if (sentTo !== null || shownOnly) return sentTo
    if (draftMaterializationGeneration() !== generation) return null
    return useChatStore.getState().activeSessionId
  }
  void loadSessionSummaryComponents()
    .then((chunk) =>
      chunk.linkWhenDelivered(urls, delivered, { deliveredTo, queryClient: rendererQueryClient }),
    )
    .catch((error: unknown) => {
      logger.warn('Could not link the mentioned change requests', { error: String(error) })
    })
}
