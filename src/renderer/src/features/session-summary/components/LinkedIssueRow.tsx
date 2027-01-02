import type { SessionId } from '@shared/types/brand'
import type { IssueStateReason } from '@shared/types/issue-tracker'
import type { LinkedIssue } from '@shared/types/linked-issue'
import {
  CheckCircle2,
  CircleDot,
  ExternalLink,
  Eye,
  Link,
  Link2,
  LoaderCircle,
  Unlink,
} from 'lucide-react'
import { issueWatchText, useIssueWatchToggle } from '@/queries/issue-watch'
import { useLinkedIssueActions } from '@/queries/linked-issues'
import { cn } from '@/shared/lib/cn'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { Button } from '@/shared/ui/Button'
import { openWorkspaceWebLink } from '@/shell/open-workspace-web-link'
import { useUIStore } from '@/shell/ui-store'

function describeIssueVisual(
  plainLink: boolean,
  state: 'open' | 'closed' | null,
  stateReason: IssueStateReason,
) {
  if (plainLink) return { Icon: Link2, tone: 'text-text-tertiary', stateWord: '' }
  if (state === 'closed') {
    return {
      Icon: CheckCircle2,
      tone: stateReason === 'not-planned' ? 'text-neutral' : 'text-review',
      stateWord: 'Closed',
    }
  }
  if (state === 'open') return { Icon: CircleDot, tone: 'text-success', stateWord: 'Open' }
  return { Icon: CircleDot, tone: 'text-text-tertiary', stateWord: '' }
}

function issueRowSubline(
  plainLink: boolean,
  hasTitle: boolean,
  reference: string,
  host: string | null,
) {
  if (hasTitle) return reference
  return plainLink ? '' : (host ?? '')
}

function describeLinkedIssueRow(issue: LinkedIssue) {
  const plainLink = issue.identity.number === null
  const visual = describeIssueVisual(
    plainLink,
    issue.snapshot?.state ?? null,
    issue.snapshot?.stateReason ?? null,
  )
  const number = issue.identity.number === null ? '' : `#${String(issue.identity.number)}`
  const repo =
    issue.identity.owner !== null && issue.identity.repository !== null
      ? `${issue.identity.owner}/${issue.identity.repository}`
      : null
  const reference = [repo, number].filter(Boolean).join(' ')
  const address = issue.identity.url.replace(/^https?:\/\//u, '').replace(/\/$/u, '')
  const snapshotTitle = issue.snapshot?.title ?? null
  const hasTitle = !plainLink && snapshotTitle !== null
  const title = plainLink ? address : (snapshotTitle ?? (reference || issue.identity.url))
  const subline = issueRowSubline(plainLink, hasTitle, reference, issue.identity.host)
  return { ...visual, number, reference, subline, address, title }
}

/**
 * The eye on a Linked issue (CONTEXT.md, Change request watch): a click starts the Session's
 * watch of the issue, or stops the one running. The Host's refusal shows as a toast.
 */
function LinkedIssueWatchToggle({
  issue,
  sessionId,
  reference,
}: {
  readonly issue: LinkedIssue
  readonly sessionId: SessionId
  readonly reference: string
}) {
  const { pending, toggle } = useIssueWatchToggle(sessionId, issue.identity.url)
  const showToast = useUIStore((state) => state.showToast)
  const watched = issue.watch !== null
  const text = issueWatchText(watched, reference)
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label={text.label}
      title={pending ? undefined : text.title}
      aria-busy={pending ? true : undefined}
      aria-disabled={pending ? true : undefined}
      className={cn(
        'aria-disabled:cursor-progress',
        watched
          ? 'bg-accent-fill/10 text-accent hover:bg-accent-fill/20 hover:text-accent'
          : 'text-text-tertiary',
      )}
      onClick={() => {
        void toggle(watched).then((refusal) => {
          if (refusal !== null) showToast(refusal, 'error')
        })
      }}
    >
      {pending ? (
        <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin" />
      ) : (
        <Eye aria-hidden="true" className="size-3.5" />
      )}
    </Button>
  )
}

export function LinkedIssueRow({
  issue,
  sessionId,
  layout = 'compact',
}: {
  readonly issue: LinkedIssue
  readonly sessionId: SessionId
  readonly layout?: 'compact' | 'roomy'
}) {
  const actions = useLinkedIssueActions(sessionId)
  const showToast = useUIStore((state) => state.showToast)
  const view = describeLinkedIssueRow(issue)
  const { Icon } = view
  const labelTarget = view.reference || view.address
  const copyTarget = view.number || view.address

  function openSite() {
    void openWorkspaceWebLink(sessionId, issue.identity.url).catch((cause: unknown) => {
      showToast(ipcFailureMessage(cause, 'Could not open this issue.'), 'error')
    })
  }

  function copyLink() {
    api.copyToClipboard(issue.identity.url)
    showToast('Copied issue link.', 'neutral')
  }

  function unlink() {
    void actions.unlink({ url: issue.identity.url }).then((result) => {
      if (result.status === 'failed') showToast(result.message, 'error')
    })
  }

  return (
    <div
      data-qa="linked-issue-row"
      className={cn(
        'group flex items-start gap-2 rounded-md transition-colors hover:bg-bg-hover',
        layout === 'roomy' ? 'border border-border bg-bg px-3 py-2.5' : 'px-2 py-1.5',
      )}
    >
      <Icon aria-hidden="true" className={cn('mt-0.5 size-4 shrink-0', view.tone)} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <Button
          variant="unstyled"
          data-linked-issue-open=""
          title={view.title}
          onClick={openSite}
          className="line-clamp-2 min-h-5 text-left text-sm font-medium text-text-primary leading-5 hover:underline"
        >
          {view.title}
        </Button>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-text-tertiary">
          {view.subline === '' ? null : <span className="truncate">{view.subline}</span>}
          {view.stateWord === '' ? null : (
            <span className={cn('shrink-0', view.tone)}>{view.stateWord}</span>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {issue.identity.number === null ? null : (
          <LinkedIssueWatchToggle issue={issue} sessionId={sessionId} reference={labelTarget} />
        )}
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={`Open ${labelTarget} on site`}
          title="Open on site"
          onClick={openSite}
          className="text-text-tertiary"
        >
          <ExternalLink aria-hidden="true" className="size-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={`Copy link to ${copyTarget}`}
          title="Copy link"
          onClick={copyLink}
          className="text-text-tertiary"
        >
          <Link aria-hidden="true" className="size-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={`Unlink ${labelTarget} from this session`}
          title="Unlink from session"
          onClick={unlink}
          className="text-text-tertiary hover:text-error-text"
        >
          <Unlink aria-hidden="true" className="size-3.5" />
        </Button>
      </div>
    </div>
  )
}
