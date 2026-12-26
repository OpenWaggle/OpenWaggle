import type { ChangeRequestLinkedSession } from '@shared/types/change-request-linked-sessions'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import { Eye, FileDiff, LoaderCircle, SquareArrowOutUpRight, SquarePen } from 'lucide-react'
import { useId, useState } from 'react'
import { requestNoun } from '@/features/change-request-inspector/components'
import { useLinkedChangeRequestActions } from '@/queries/linked-change-requests'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { useChangeRequestWorkOn } from '../hooks/use-change-request-work-on'
import { NOT_A_PROJECT_EXPLANATION } from '../model/detail-words'
import { OFF_CONTROL_CLASS } from '../model/off-control'

/*
 * "Work on this" (story 44) and the Session that already works on the request: "Open Session"
 * first when one links it, with "Work on this" as the second choice, and the watch of that
 * Session (Change request watch). The refusals read as what to do, under the actions.
 */

/** The page's one filled action, as the mock-up draws it, at the secondary buttons' size. */
const ACCENT_FILL =
  'inline-flex items-center gap-1.5 rounded-md border border-transparent bg-accent-fill px-2.5 py-1.5 text-xs font-medium text-on-accent hover:brightness-110'

function WatchButton({
  session,
  url,
  onNotice,
}: {
  readonly session: ChangeRequestLinkedSession
  readonly url: string
  readonly onNotice: (message: string | null) => void
}) {
  const actions = useLinkedChangeRequestActions(session.sessionId)
  const [pending, setPending] = useState(false)
  const toggle = async () => {
    if (pending) return
    setPending(true)
    onNotice(null)
    try {
      const result = session.watching
        ? await actions.stopWatch({ url })
        : await actions.startWatch({ url }, 'checks')
      if (result.status === 'refused' || result.status === 'failed') {
        onNotice(result.message ?? 'The watch did not change.')
      }
    } finally {
      setPending(false)
    }
  }
  const title = session.watching
    ? `“${session.title}” is watching this request. Click to stop.`
    : `Watch until checks finish. “${session.title}” hears when they fail or pass.`
  return (
    <Button
      variant="secondary"
      size="sm"
      aria-pressed={session.watching}
      aria-busy={pending ? true : undefined}
      title={title}
      className={cn(session.watching && 'border-accent/40 text-accent')}
      leftIcon={
        pending ? (
          <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
        ) : (
          <Eye className="size-3.5" aria-hidden="true" />
        )
      }
      onClick={() => void toggle()}
    >
      {session.watching ? 'Watching' : 'Watch'}
    </Button>
  )
}

function closed(state: ChangeRequestPageDetail['detail']['state']) {
  return state === 'merged' || state === 'closed'
}

export function DetailWorkOn({
  page,
  onNotice,
  onExplain,
}: {
  readonly page: ChangeRequestPageDetail
  /** A refusal to show under the actions, or null to clear it. */
  readonly onNotice: (message: string | null) => void
  /** Why an action is off, to show under the actions as a plain note. */
  readonly onExplain: (message: string) => void
}) {
  const reasonId = useId()
  const { detail, projectPath } = page
  const work = useChangeRequestWorkOn(detail.url, onNotice)
  const session = work.session
  const workTitle =
    projectPath === null
      ? NOT_A_PROJECT_EXPLANATION
      : `Start a Session in a worktree on ${detail.headRef}`
  // The page's one filled action, while it can work: a merged or closed request cannot be worked
  // on (the Host refuses it), and one outside every project draws plain and off.
  const notProject = projectPath === null
  const filled = session === null && !notProject
  const workOn = closed(detail.state) ? null : (
    <>
      {notProject ? (
        <span id={reasonId} className="sr-only">
          {NOT_A_PROJECT_EXPLANATION}
        </span>
      ) : null}
      <Button
        variant={filled ? 'unstyled' : 'secondary'}
        className={filled ? ACCENT_FILL : OFF_CONTROL_CLASS}
        aria-disabled={notProject || work.pending}
        aria-busy={work.pending ? true : undefined}
        // The title shows to a pointer; the description is read with the button, and pressing it
        // says the reason under the actions, where a keyboard reaches it too.
        aria-describedby={notProject ? reasonId : undefined}
        title={workTitle}
        // No icon on a narrow detail, so the actions keep to one row.
        leftIcon={<SquarePen className="size-3.5 @max-xl/header:hidden" aria-hidden="true" />}
        onClick={() => {
          if (notProject) onExplain(NOT_A_PROJECT_EXPLANATION)
          else void work.start()
        }}
      >
        {work.pending ? 'Starting…' : 'Work on this'}
      </Button>
    </>
  )
  if (session === null) return workOn
  return (
    <>
      <Button
        variant="unstyled"
        className={ACCENT_FILL}
        title={`Open “${session.title}”`}
        leftIcon={<SquareArrowOutUpRight className="size-3.5" aria-hidden="true" />}
        onClick={() => work.open(session.sessionId)}
      >
        Open Session
      </Button>
      {work.onBranch ? (
        <Button
          variant="secondary"
          size="sm"
          title={`Read this ${requestNoun(detail.repository.provider)}'s code in “${session.title}”'s Changes panel`}
          leftIcon={<FileDiff className="size-3.5" aria-hidden="true" />}
          onClick={() => work.open(session.sessionId, 'diff')}
        >
          Open in Changes
        </Button>
      ) : null}
      {workOn}
      <WatchButton session={session} url={detail.url} onNotice={onNotice} />
    </>
  )
}
