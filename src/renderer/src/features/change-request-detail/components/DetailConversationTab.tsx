import {
  ChangeRequestConversationTab,
  ChangeRequestMarkdown,
  type ConversationDescription,
  type InspectorContext,
  InspectorMarkdownContext,
  type MarkdownImages,
} from '@/features/change-request-inspector/components'
import { ThreadCodeContext } from './ThreadCodeContext'

/*
 * The detail's Conversation tab: the inspector's conversation with the request's description
 * first, the timeline between the comments, and each open review thread's code. It loads in its
 * own chunk when the tab first shows, with the Markdown that draws the comments.
 */

function renderMarkdown(text: string, images: MarkdownImages | null) {
  return <ChangeRequestMarkdown images={images}>{text}</ChangeRequestMarkdown>
}

export function DetailConversationTab({
  url,
  context,
  description,
}: {
  readonly url: string
  readonly context: InspectorContext
  readonly description: ConversationDescription
}) {
  const withCode: InspectorContext = {
    ...context,
    threadContext: (thread) => <ThreadCodeContext url={url} thread={thread} />,
  }
  return (
    <InspectorMarkdownContext value={renderMarkdown}>
      <ChangeRequestConversationTab url={url} context={withCode} description={description} />
    </InspectorMarkdownContext>
  )
}
