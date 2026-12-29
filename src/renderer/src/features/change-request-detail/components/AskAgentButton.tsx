import type { SessionId } from '@shared/types/brand'
import type { ChangeRequestComment } from '@shared/types/change-request-conversation'
import { LoaderCircle, MessageSquareShare } from 'lucide-react'
import { useChangeRequestPatch } from '@/queries/change-request-page-sections'
import { useChangeRequestConversation } from '@/queries/change-request-reads'
import { Button } from '@/shared/ui/Button'
import { useAskAgent } from '../hooks/use-ask-agent'
import { askAgentAttachment, isPlacedThread, type PlacedThread } from '../model/ask-agent-payload'

/**
 * The Session a comment goes to: the one that links the request, named by its title, on the Pull
 * requests page; the inspector's own Session, with no title, in the inspector.
 */
interface AskAgentSession {
  readonly sessionId: SessionId
  readonly title: string | null
}

/**
 * "Ask the agent" on a review comment (story 30): opens the Session and adds the comment, with the
 * lines it was written on, to its Composer. The person writes the question and sends it; nothing
 * is sent from here.
 */
function AskAgentButton({
  url,
  thread,
  comment,
  session,
  open,
}: {
  readonly url: string
  readonly thread: PlacedThread
  readonly comment: ChangeRequestComment
  readonly session: AskAgentSession
  readonly open: (sessionId: SessionId) => void
}) {
  // The thread's code context reads the same patch, so this costs no read of its own.
  const patch = useChangeRequestPatch(url, thread.path).outcome
  const { ask, pending, failure } = useAskAgent(open)
  const attachment = askAgentAttachment({
    requestUrl: url,
    thread,
    comment,
    patch: patch?.ok === true ? patch.value.patch : null,
  })
  const target = session.title === null ? 'this Session' : `“${session.title}”`
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <Button
        variant="ghost"
        size="xs"
        aria-busy={pending ? true : undefined}
        aria-disabled={pending ? true : undefined}
        title={`Add this comment to ${target} as context`}
        leftIcon={
          pending ? (
            <LoaderCircle className="size-3 animate-spin" aria-hidden="true" />
          ) : (
            <MessageSquareShare className="size-3" aria-hidden="true" />
          )
        }
        onClick={() => void ask(session.sessionId, attachment)}
      >
        Ask the agent
      </Button>
      {failure === null ? null : (
        <span role="alert" className="text-xs text-error-text">
          {failure}
        </span>
      )}
    </span>
  )
}

/**
 * The conversation's comment actions: "Ask the agent" on each comment of a review thread on a
 * file's line, for the Pull requests page's Conversation tab and the inspector's alike. None while
 * no Session takes the comment.
 */
export function useAskAgentActions({
  url,
  activity,
  session,
  open,
}: {
  readonly url: string
  /** The host reads the conversation; without it there are no threads. */
  readonly activity: boolean
  readonly session: AskAgentSession | null
  readonly open: (sessionId: SessionId) => void
}) {
  const conversation = useChangeRequestConversation(activity ? url : null).outcome
  /* The thread of each review comment on a file's line: what "Ask the agent" quotes. */
  const threadOf = new Map<string, PlacedThread>()
  for (const thread of conversation?.ok === true ? conversation.value.reviewThreads : []) {
    if (!isPlacedThread(thread)) continue
    for (const comment of thread.comments) threadOf.set(comment.id, thread)
  }
  return (comment: ChangeRequestComment) => {
    const thread = threadOf.get(comment.id)
    if (session === null || thread === undefined) return null
    return (
      <AskAgentButton url={url} thread={thread} comment={comment} session={session} open={open} />
    )
  }
}
