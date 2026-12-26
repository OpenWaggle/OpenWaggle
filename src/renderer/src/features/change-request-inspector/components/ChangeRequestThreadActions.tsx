import type { ChangeRequestReviewThread } from '@shared/types/change-request-conversation'
import { useRef, useState } from 'react'
import { useChangeRequestWrite } from '@/queries/change-request-page-writes'
import { Button } from '@/shared/ui/Button'
import {
  PENDING_CONTROL_CLASS,
  WriteError,
  writeFailureMessage,
} from './change-request-write-parts'
import { ChangeRequestComposer, type ComposerWords } from './ChangeRequestComposer'
import type { EntryProps } from './ChangeRequestCommentView'

const REPLY_WORDS: ComposerWords = {
  label: 'Reply to this thread',
  placeholder: 'Reply',
  submit: 'Reply',
  pending: 'Replying…',
}

function resolveLabel(resolved: boolean, pending: boolean) {
  if (pending) return resolved ? 'Unresolving…' : 'Resolving…'
  return resolved ? 'Unresolve' : 'Resolve'
}

/**
 * Reply and Resolve (or Unresolve) under an open thread, each where the host and the thread allow
 * it. A reply opens a field under them; Escape, Cancel or a sent reply closes it and gives focus
 * back to Reply.
 */
export function ThreadActions(props: EntryProps & { readonly thread: ChangeRequestReviewThread }) {
  const { thread, url, abilities } = props
  const [replying, setReplying] = useState(false)
  const [resolveError, setResolveError] = useState<string | null>(null)
  const replyButton = useRef<HTMLButtonElement>(null)
  const reply = useChangeRequestWrite(url)
  const resolve = useChangeRequestWrite(url)
  const canReply = abilities.threadReplies && thread.viewerCanReply === true
  const canResolve = abilities.resolveThreads && thread.viewerCanResolve === true
  if (!canReply && !canResolve) return null
  const closeReply = () => {
    setReplying(false)
    replyButton.current?.focus()
  }
  const toggleResolved = async () => {
    if (resolve.pending) return
    setResolveError(null)
    const result = await resolve.write({
      action: 'resolve-thread',
      threadId: thread.id,
      resolved: !thread.resolved,
    })
    setResolveError(writeFailureMessage(result))
  }
  return (
    <div className="border-t border-border px-3 py-1.5">
      <div className="flex min-w-0 flex-wrap items-center gap-1">
        {canReply ? (
          <Button
            ref={replyButton}
            variant="ghost"
            size="xs"
            aria-expanded={replying}
            onClick={() => (replying ? closeReply() : setReplying(true))}
          >
            Reply
          </Button>
        ) : null}
        {canResolve ? (
          <Button
            variant="ghost"
            size="xs"
            aria-disabled={resolve.pending}
            className={PENDING_CONTROL_CLASS}
            onClick={() => void toggleResolved()}
          >
            {resolveLabel(thread.resolved, resolve.pending)}
          </Button>
        ) : null}
      </div>
      {resolveError === null ? null : <WriteError message={resolveError} />}
      {replying ? (
        <div className="mt-1.5 mb-1">
          <ChangeRequestComposer
            words={REPLY_WORDS}
            focusOnOpen
            write={(body) => reply.write({ action: 'reply', threadId: thread.id, body })}
            onDone={closeReply}
            onCancel={closeReply}
          />
        </div>
      ) : null}
    </div>
  )
}
