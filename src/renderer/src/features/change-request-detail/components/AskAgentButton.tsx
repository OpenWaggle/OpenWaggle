import type { SessionId } from '@shared/types/brand'
import type { ChangeRequestComment } from '@shared/types/change-request-conversation'
import type { ChangeRequestLinkedSession } from '@shared/types/change-request-linked-sessions'
import { LoaderCircle, MessageSquareShare } from 'lucide-react'
import { useChangeRequestPatch } from '@/queries/change-request-page-sections'
import { Button } from '@/shared/ui/Button'
import { useAskAgent } from '../hooks/use-ask-agent'
import { askAgentAttachment, type PlacedThread } from '../model/ask-agent-payload'

/**
 * "Ask the agent" on a review comment (story 30): opens the Session that links the request and
 * adds the comment, with the lines it was written on, to its Composer. The person writes the
 * question and sends it; nothing is sent from here.
 */
export function AskAgentButton({
  url,
  thread,
  comment,
  session,
  open,
}: {
  readonly url: string
  readonly thread: PlacedThread
  readonly comment: ChangeRequestComment
  readonly session: ChangeRequestLinkedSession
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
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <Button
        variant="ghost"
        size="xs"
        aria-busy={pending ? true : undefined}
        aria-disabled={pending ? true : undefined}
        title={`Add this comment to “${session.title}” as context`}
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
