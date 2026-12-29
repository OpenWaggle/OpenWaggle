import type { LinkedIssueGlyph, SessionLinkedIssueSummary } from '@shared/types/linked-issue'
import { CheckCircle2, CircleDot, Link2 } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { HoverCard } from '@/shared/ui/HoverCard'
import {
  changeRequestGlyphLabel,
  changeRequestNeedsMark,
  changeRequestNoun,
  changeRequestNumberLabel,
  changeRequestPresentation,
  isPlainChangeRequestLink,
} from '../lib/change-request-glyph'
import type { SessionChangeRequestGlyphProps } from '../model/sidebar-change-request'
import { QuietBoundary } from './QuietBoundary'
import { SessionChangeRequestCard } from './SessionChangeRequestCard'

/** A row's glyph; one that throws draws nothing and leaves the row standing. */
export function SessionChangeRequestGlyph(props: SessionChangeRequestGlyphProps) {
  return (
    <QuietBoundary>
      <ChangeRequestGlyphButton {...props} />
    </QuietBoundary>
  )
}

function issuePresentation(issue: LinkedIssueGlyph) {
  if (issue.number === null) return { Icon: Link2, tone: 'text-text-tertiary', word: '' }
  if (issue.state === 'closed') {
    return {
      Icon: CheckCircle2,
      tone: issue.stateReason === 'not-planned' ? 'text-neutral' : 'text-review',
      word: 'Closed',
    }
  }
  return {
    Icon: CircleDot,
    tone: issue.state === 'open' ? 'text-success' : 'text-text-tertiary',
    word: issue.state === 'open' ? 'Open' : '',
  }
}

function IssueOnlyGlyphButton({
  issueRow,
  detailed,
  projectPath,
}: {
  readonly issueRow: SessionLinkedIssueSummary
  readonly detailed: boolean
  readonly projectPath: string | null
}) {
  const main = issueRow.issues.find((item) => item.key === issueRow.mainKey) ?? issueRow.issues[0]
  if (main === undefined) return null
  const state = issuePresentation(main)
  const count = issueRow.issues.length
  const num = main.number === null ? '' : `#${String(main.number)}`
  const words = [num, state.word].filter(Boolean).join(' ')
  const label = `Issue ${words || main.url}${count > 1 ? ` and ${count - 1} more` : ''}`
  return (
    <HoverCard
      label="Linked to this session"
      trigger={(triggerProps) => (
        <Button
          {...triggerProps}
          variant="unstyled"
          aria-label={label}
          aria-description="Shows the issues linked to this session"
          data-qa="sidebar-row-issue"
          data-one-line-glyph={detailed ? undefined : ''}
          data-state={main.state ?? 'unread'}
          className={cn(
            'relative z-10 flex shrink-0 items-center gap-1 rounded text-xs tabular-nums transition-colors hover:bg-bg-hover aria-expanded:bg-bg-active',
            detailed ? '-my-0.5 h-5 px-0.5' : 'size-5 justify-center',
          )}
        >
          <span className={cn('relative grid size-3.5 place-items-center', state.tone)}>
            <state.Icon aria-hidden="true" className="size-3.5" />
          </span>
          {detailed && (words !== '' || count > 1) ? (
            <span className="text-text-tertiary">
              {words}
              {count > 1 ? `${words === '' ? '' : ' '}+${String(count - 1)}` : ''}
            </span>
          ) : null}
        </Button>
      )}
    >
      {(close) => (
        <SessionChangeRequestCard
          row={null}
          issueRow={issueRow}
          projectPath={projectPath}
          onClose={close}
        />
      )}
    </HoverCard>
  )
}

function ChangeRequestGlyphButton({
  row,
  issueRow = null,
  detailed,
  projectPath,
}: SessionChangeRequestGlyphProps) {
  if (row === null) {
    if (issueRow === null) return null
    return (
      <IssueOnlyGlyphButton issueRow={issueRow} detailed={detailed} projectPath={projectPath} />
    )
  }
  const { main, count } = row
  const issueCount = issueRow?.issues.length ?? 0
  const totalCount = count + issueCount
  const state = changeRequestPresentation(main)
  const plainLink = isPlainChangeRequestLink(main)
  const words = plainLink ? '' : [changeRequestNumberLabel(main), state.word].join(' ').trim()
  const label = changeRequestGlyphLabel(main, totalCount)
  return (
    <HoverCard
      label="Linked to this session"
      trigger={(triggerProps) => (
        <Button
          {...triggerProps}
          variant="unstyled"
          aria-label={label}
          aria-description={`Shows the ${changeRequestNoun(main.provider)}s${issueCount > 0 ? ' and issues' : ''} linked to this session`}
          data-qa="sidebar-row-change-request"
          data-one-line-glyph={detailed ? undefined : ''}
          data-state={plainLink ? 'link' : (main.state ?? 'unread')}
          className={cn(
            'relative z-10 flex shrink-0 items-center gap-1 rounded text-xs tabular-nums transition-colors hover:bg-bg-hover aria-expanded:bg-bg-active',
            detailed ? '-my-0.5 h-5 px-0.5' : 'size-5 justify-center',
          )}
        >
          <span className={cn('relative grid size-3.5 place-items-center', state.tone)}>
            <state.Icon aria-hidden="true" className="size-3.5" />
            {changeRequestNeedsMark(main) ? (
              <span
                aria-hidden="true"
                data-qa="sidebar-row-change-request-mark"
                className="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-error"
              />
            ) : null}
          </span>
          {detailed && (words !== '' || totalCount > 1) ? (
            <span className="text-text-tertiary">
              {words}
              {totalCount > 1 ? `${words === '' ? '' : ' '}+${String(totalCount - 1)}` : ''}
            </span>
          ) : null}
        </Button>
      )}
    >
      {(close) => (
        <SessionChangeRequestCard
          row={row}
          issueRow={issueRow}
          projectPath={projectPath}
          onClose={close}
        />
      )}
    </HoverCard>
  )
}
