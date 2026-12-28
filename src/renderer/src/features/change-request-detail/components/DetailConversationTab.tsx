import {
  ChangeRequestConversationTab,
  ChangeRequestMarkdown,
  type ConversationDescription,
  type InspectorContext,
  InspectorMarkdownContext,
  type MarkdownImages,
} from '@/features/change-request-inspector/components'
import { useLinkedSession } from '../hooks/use-linked-session'
import { useAskAgentActions } from './AskAgentButton'
import { ThreadCodeContext } from './ThreadCodeContext'

/*
 * The detail's Conversation tab: the inspector's conversation with the request's description
 * first, the timeline between the comments, and each open review thread's code. A review comment
 * offers "Ask the agent" when a Session links the request. It loads in its own chunk when the tab
 * first shows, with the Markdown that draws the comments.
 */

function renderMarkdown(text: string, images: MarkdownImages | null) {
  return <ChangeRequestMarkdown images={images}>{text}</ChangeRequestMarkdown>
}

export function DetailConversationTab({
  url,
  context,
  description,
  activity,
}: {
  readonly url: string
  readonly context: InspectorContext
  readonly description: ConversationDescription
  /** The host reads the conversation; without it the description stands alone. */
  readonly activity: boolean
}) {
  const linked = useLinkedSession(url)
  const askAgent = useAskAgentActions({
    url,
    activity,
    session: linked.session,
    open: linked.open,
  })
  const withCode: InspectorContext = {
    ...context,
    threadContext: (thread) => <ThreadCodeContext url={url} thread={thread} />,
    commentActions: askAgent,
  }
  return (
    <InspectorMarkdownContext value={renderMarkdown}>
      <ChangeRequestConversationTab
        url={url}
        context={withCode}
        description={description}
        activity={activity}
      />
    </InspectorMarkdownContext>
  )
}
