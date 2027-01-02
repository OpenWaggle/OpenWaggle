import type { SessionId } from '@shared/types/brand'
import { Eye, LoaderCircle } from 'lucide-react'
import { issueWatchText, useIssueWatch } from '@/queries/issue-watch'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { useUIStore } from '@/shell/ui-store'

/**
 * The Watch control of an issue (CONTEXT.md, Change request watch): "Watch" while the Session
 * does not watch it, "Watching" while it does. A click starts or stops the Session's watch, which
 * wakes its agent for a comment, a close or reopen, or a change of labels or assignees. Starting
 * links the issue to the Session first. The Host's refusal shows as a toast.
 *
 * `sessionId` is the Session that would hear about the issue; `url` is the issue's address.
 */
export function IssueWatchButton({
  url,
  sessionId,
}: {
  readonly url: string
  readonly sessionId: SessionId
}) {
  const { watched, pending, toggle } = useIssueWatch(sessionId, url)
  const showToast = useUIStore((state) => state.showToast)
  const text = issueWatchText(watched, 'this issue')

  function onClick() {
    void toggle(watched).then((refusal) => {
      if (refusal !== null) showToast(refusal, 'error')
    })
  }

  return (
    <Button
      variant="secondary"
      size="sm"
      title={pending ? undefined : text.title}
      aria-busy={pending ? true : undefined}
      aria-disabled={pending ? true : undefined}
      className={cn(
        'aria-disabled:cursor-progress',
        watched && 'border-accent/30 bg-accent-fill/10 text-accent hover:text-accent',
      )}
      onClick={onClick}
      leftIcon={
        pending ? (
          <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin" />
        ) : (
          <Eye aria-hidden="true" className="size-3.5" />
        )
      }
    >
      {watched ? 'Watching' : 'Watch'}
    </Button>
  )
}
