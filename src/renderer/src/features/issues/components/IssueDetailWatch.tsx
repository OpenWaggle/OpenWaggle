import type { IssueLinkedSession } from '@shared/types/issue-page'
import { Eye } from 'lucide-react'
import { useId, useState } from 'react'
import { issueWatchText, useIssueWatch } from '@/queries/issue-watch'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'
import { useUIStore } from '@/shell/ui-store'
import { IssueWatchButton } from './IssueWatchButton'

const NO_SESSION_HINT =
  'Start a Session on this issue with Work on this, or link one, and it can watch the issue.'

/** One linked Session's watch of the issue, as a menu row that turns it on or off. */
function WatchRow({
  url,
  session,
}: {
  readonly url: string
  readonly session: IssueLinkedSession
}) {
  const { watched, pending, toggle } = useIssueWatch(session.sessionId, url)
  const showToast = useUIStore((state) => state.showToast)
  const text = issueWatchText(watched, 'this issue')
  return (
    <Button
      variant="row"
      size="xs"
      radius="none"
      role="menuitemcheckbox"
      aria-checked={watched}
      aria-disabled={pending ? true : undefined}
      title={text.title}
      onClick={() =>
        void toggle(watched).then((refusal) => {
          if (refusal !== null) showToast(refusal, 'error')
        })
      }
      className="min-h-8 gap-2 px-3"
    >
      <Eye
        aria-hidden="true"
        className={watched ? 'size-3.5 shrink-0 text-accent' : 'size-3.5 shrink-0'}
      />
      <span className="min-w-0 flex-1 truncate">{session.title}</span>
      <span className="shrink-0 text-xs text-text-tertiary">{watched ? 'On' : 'Off'}</span>
    </Button>
  )
}

/**
 * Watch, on the issue's detail (#702, PR #834), which wakes the agent of a linked Session about the
 * issue's comments, closing and reopening, labels and assignees. A watch belongs to a Session, so
 * one linked Session is a plain toggle, several are a menu of them with each one's On or Off, and
 * an issue no Session links says what to do first.
 */
export function IssueDetailWatch({
  url,
  linked,
}: {
  readonly url: string
  readonly linked: readonly IssueLinkedSession[]
}) {
  const [open, setOpen] = useState(false)
  const hintId = useId()
  const live = linked.filter((session) => !session.archived)
  const only = live[0]
  if (only === undefined) {
    return (
      <>
        <Button
          variant="secondary"
          size="xs"
          aria-disabled
          aria-describedby={hintId}
          title={NO_SESSION_HINT}
          leftIcon={<Eye aria-hidden="true" className="size-3.5" />}
          className="aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
        >
          Watch
        </Button>
        <span id={hintId} className="sr-only">
          {NO_SESSION_HINT}
        </span>
      </>
    )
  }
  if (live.length === 1) return <IssueWatchButton url={url} sessionId={only.sessionId} />
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      placement="bottom-start"
      role="menu"
      ariaLabel="Watch with a session"
      className="w-64 py-1"
      trigger={
        <Button
          variant="secondary"
          size="xs"
          aria-expanded={open}
          leftIcon={<Eye aria-hidden="true" className="size-3.5" />}
          onClick={() => setOpen(!open)}
        >
          Watch
        </Button>
      }
    >
      {live.map((session) => (
        <WatchRow key={session.sessionId} url={url} session={session} />
      ))}
    </Popover>
  )
}
