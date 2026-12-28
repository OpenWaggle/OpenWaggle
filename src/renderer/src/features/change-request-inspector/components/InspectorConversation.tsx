import { SessionId } from '@shared/types/brand'
import { useAskAgentActions } from '@/features/change-request-detail/components'
import { ChangeRequestConversationTab } from './ChangeRequestConversationTab'
import type { InspectorContext } from './inspector-links'
import { useChangeRequestReads } from './use-change-request-abilities'

/** The inspector already shows its own Session, whose Composer is beside it: nothing to open. */
function stayInSession() {}

/**
 * The inspector's Conversation tab, with "Ask the agent" on each review comment on a file's line
 * (story 30): it adds the comment, with the lines it was written on, to this Session's Composer as
 * context, as the Pull requests page adds it to the Session that links the request. Nothing is
 * sent.
 */
export function InspectorConversation({
  url,
  context,
  sessionId,
}: {
  readonly url: string
  readonly context: InspectorContext
  readonly sessionId: string | null
}) {
  const commentActions = useAskAgentActions({
    url,
    activity: useChangeRequestReads(url).activity,
    session: sessionId === null ? null : { sessionId: SessionId(sessionId), title: null },
    open: stayInSession,
  })
  return <ChangeRequestConversationTab url={url} context={{ ...context, commentActions }} />
}
