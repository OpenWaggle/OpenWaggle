import {
  ChangeRequestConversationTab,
  ChangeRequestMarkdown,
  type ConversationDescription,
  type InspectorContext,
  InspectorMarkdownContext,
  type MarkdownImages,
} from '@/features/change-request-inspector/components'
import type { ChangeRequestComment } from '@shared/types/change-request-conversation'
import { useChangeRequestConversation } from '@/queries/change-request-reads'
import { useLinkedSession } from '../hooks/use-linked-session'
import { isPlacedThread, type PlacedThread } from '../model/ask-agent-payload'
import { AskAgentButton } from './AskAgentButton'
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
  const conversation = useChangeRequestConversation(activity ? url : null).outcome
  /* The thread of each review comment on a file's line: what "Ask the agent" quotes. */
  const threadOf = new Map<string, PlacedThread>()
  for (const thread of conversation?.ok === true ? conversation.value.reviewThreads : []) {
    if (!isPlacedThread(thread)) continue
    for (const comment of thread.comments) threadOf.set(comment.id, thread)
  }
  const session = linked.session
  const askAgent = (comment: ChangeRequestComment) => {
    const thread = threadOf.get(comment.id)
    if (session === null || thread === undefined) return null
    return (
      <AskAgentButton
        url={url}
        thread={thread}
        comment={comment}
        session={session}
        open={linked.open}
      />
    )
  }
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
