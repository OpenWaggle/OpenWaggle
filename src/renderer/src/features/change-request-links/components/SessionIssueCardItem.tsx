import type { LinkedIssueGlyph } from '@shared/types/linked-issue'
import { CheckCircle2, CircleDot, ExternalLink, Link, Link2 } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'

function describeIssueVisual(
  plainLink: boolean,
  state: LinkedIssueGlyph['state'],
  stateReason: LinkedIssueGlyph['stateReason'],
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

function describeIssueCard(issue: LinkedIssueGlyph) {
  const plainLink = issue.number === null
  const visual = describeIssueVisual(plainLink, issue.state, issue.stateReason)
  const number = issue.number === null ? '' : `#${String(issue.number)}`
  const reference = [issue.repository, number].filter(Boolean).join(' ')
  const address = issue.url.replace(/^https?:\/\//u, '').replace(/\/$/u, '')
  const hasTitle = !plainLink && issue.title !== null
  const title = plainLink ? address : (issue.title ?? (reference || issue.url))
  const linkLabel = hasTitle ? reference || address : address
  return { ...visual, number, reference, linkLabel, address, title }
}

export function SessionIssueCardItem({
  issue,
  onOpen,
  onCopyLink,
}: {
  readonly issue: LinkedIssueGlyph
  readonly onOpen: (url: string) => void
  readonly onCopyLink: (url: string) => void
}) {
  const { Icon, tone, stateWord, number, reference, linkLabel, address, title } =
    describeIssueCard(issue)
  return (
    <li
      data-qa="linked-issue-card-item"
      className="flex gap-2 border-border-light px-3 py-2 not-first:border-t"
    >
      <Icon aria-hidden="true" className={cn('mt-0.5 size-3.5 shrink-0', tone)} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <Button
          variant="unstyled"
          title={title}
          onClick={() => onOpen(issue.url)}
          className="line-clamp-2 min-h-5 text-left font-medium text-sm text-text-primary leading-5 underline-offset-2 hover:underline"
        >
          {title}
        </Button>
        <div className="flex min-w-0 items-start gap-1">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-text-tertiary">
            <Button
              variant="unstyled"
              title="Open issue"
              aria-label={`Open ${reference || address}`}
              onClick={() => onOpen(issue.url)}
              className="inline-flex min-h-5 min-w-0 items-center gap-1 text-accent underline-offset-2 hover:underline"
            >
              <span className="truncate">{linkLabel}</span>
              <ExternalLink aria-hidden="true" className="size-3 shrink-0" />
            </Button>
            {stateWord === '' ? null : <span className={cn('shrink-0', tone)}>{stateWord}</span>}
          </div>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={`Copy link to ${number || address}`}
            title="Copy link"
            onClick={() => onCopyLink(issue.url)}
            className="shrink-0 text-text-tertiary"
          >
            <Link aria-hidden="true" className="size-3" />
          </Button>
        </div>
      </div>
    </li>
  )
}
