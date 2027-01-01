import type { ChangeRequestActivity } from '@shared/types/change-request-conversation'
import type { ChangeRequestCheck, ChangeRequestLabel } from '@shared/types/change-request-hosted'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import { useNavigate } from '@tanstack/react-router'
import { CheckCircle2, Clock, MessageSquare, MinusCircle, XCircle } from 'lucide-react'
import { type ReactNode, useId, useState } from 'react'
import {
  MergeVerdictGlyph,
  providerName,
  requestNoun,
} from '@/features/change-request-inspector/components'
import { mergeVerdict } from '@/features/change-request-inspector/model'
import { cn } from '@/shared/lib/cn'
import { PULL_REQUESTS_ISSUES_PAGE_ID } from '@/shared/lib/sidebar-pages'
import { Button } from '@/shared/ui/Button'
import { type DetailReviewer, detailReviewers, type ReviewerState } from '../model/detail-reviewers'
import { closingIssues } from '../model/closing-issues'
import { canSetLabels, canSetReviewers } from '../model/detail-actions'
import { FOLDS_ON_NARROW } from '../model/header-fold'
import { LabelPicker } from './LabelPicker'
import { ReviewerPicker } from './ReviewerPicker'

/* The header's labels, reviewers and what blocks a merge. */

/** A blocked verdict shows this many sentences until the person asks for the rest. */
const SHOWN_BLOCKERS = 2

const REVIEWER: Readonly<
  Record<
    ReviewerState,
    { readonly Icon: typeof Clock; readonly tone: string; readonly words: string }
  >
> = {
  'changes-requested': { Icon: XCircle, tone: 'text-error-text', words: 'requested changes' },
  approved: { Icon: CheckCircle2, tone: 'text-success', words: 'approved' },
  requested: { Icon: Clock, tone: 'text-warning', words: 'has not reviewed yet' },
  commented: { Icon: MessageSquare, tone: 'text-text-tertiary', words: 'commented' },
  dismissed: { Icon: MinusCircle, tone: 'text-text-tertiary', words: 'had a review dismissed' },
}

function Reviewer({ reviewer }: { readonly reviewer: DetailReviewer }) {
  const { Icon, tone, words } = REVIEWER[reviewer.state]
  const sentence = `${reviewer.login} ${words}`
  return (
    <li className="inline-flex min-w-0 items-center gap-1" title={sentence}>
      <Icon className={`size-3.5 shrink-0 ${tone}`} aria-hidden="true" />
      <span className="min-w-0 truncate text-text-secondary">{reviewer.login}</span>
      <span className="sr-only">{words}</span>
    </li>
  )
}

function Label({ label }: { readonly label: ChangeRequestLabel }) {
  return (
    <li
      className="inline-flex h-5 max-w-48 min-w-0 items-center rounded-full border border-border px-2 text-xs text-text-secondary"
      title={label.description ?? label.name}
    >
      <span className="truncate">{label.name}</span>
    </li>
  )
}

function FactRow({
  name,
  action = null,
  folds = false,
  children,
}: {
  readonly name: string
  /** Folds behind the header's Details toggle on a narrow detail. */
  readonly folds?: boolean
  /** A control at the row's end, such as the pencil that opens its picker. */
  readonly action?: ReactNode
  readonly children: ReactNode
}) {
  return (
    <div className={cn('flex min-w-0 items-start gap-2', folds && FOLDS_ON_NARROW)}>
      <dt className="w-18 shrink-0 leading-5 text-text-tertiary">{name}</dt>
      <dd className="flex min-w-0 flex-1 items-start gap-2">
        <div className="min-w-0 flex-1">{children}</div>
        {action}
      </dd>
    </div>
  )
}

/**
 * The issues the description says this request closes, each a link that opens the issue on the
 * Issues tab of the same page.
 */
function ClosesRow({ page }: { readonly page: ChangeRequestPageDetail }) {
  const navigate = useNavigate()
  const closed = closingIssues(page.detail.body, page.detail.repository)
  if (closed.length === 0) return null
  return (
    <FactRow name="Closes">
      <ul className="flex flex-wrap items-center gap-x-2 gap-y-1 leading-5">
        {closed.map((issue) => (
          <li key={issue.url}>
            <Button
              variant="link"
              size="none"
              className="text-xs"
              title={`Open ${issue.label} on Issues`}
              onClick={() =>
                void navigate({
                  to: '/pages/$page',
                  params: { page: PULL_REQUESTS_ISSUES_PAGE_ID },
                  search: { issue: issue.url },
                })
              }
            >
              {issue.label}
            </Button>
          </li>
        ))}
      </ul>
    </FactRow>
  )
}

function Blockers({
  page,
  checks,
}: {
  readonly page: ChangeRequestPageDetail
  readonly checks: readonly ChangeRequestCheck[] | null
}) {
  const [showAll, setShowAll] = useState(false)
  const listId = useId()
  const { detail } = page
  const provider = detail.repository.provider
  const verdict = mergeVerdict({
    details: detail,
    checks: checks ?? detail.checks,
    noun: requestNoun(provider),
    site: providerName(provider, detail.url),
  })
  if (verdict.kind === 'finished') return null
  if (verdict.kind === 'clear' && verdict.notes.length === 0) {
    return (
      <p className="flex items-center gap-1.5 text-text-secondary">
        <MergeVerdictGlyph kind="clear" />
        Nothing blocks a merge.
      </p>
    )
  }
  const hidden = showAll ? 0 : Math.max(0, verdict.blockers.length - SHOWN_BLOCKERS)
  const shown = hidden > 0 ? verdict.blockers.slice(0, SHOWN_BLOCKERS) : verdict.blockers
  return (
    <div>
      <ul id={listId} className="space-y-1">
        {verdict.kind === 'clear' ? (
          <li className="flex min-w-0 items-center gap-1.5 text-text-secondary">
            <MergeVerdictGlyph kind="clear" />
            Nothing blocks a merge.
          </li>
        ) : null}
        {shown.map((blocker) => (
          <li key={blocker} className="flex min-w-0 gap-1.5 text-text-secondary">
            <MergeVerdictGlyph kind={verdict.kinds.get(blocker) ?? 'blocks'} className="mt-0.5" />
            {/*
             * Two lines at most on a narrow header: a sentence naming every running check would
             * push the tabs down. The whole of it stays in its title, and the Checks tab lists them.
             */}
            <span className="min-w-0 break-words @max-xl/header:line-clamp-2" title={blocker}>
              {blocker}
            </span>
          </li>
        ))}
        {verdict.notes.map((note) => (
          <li key={note} className="flex min-w-0 gap-1.5 text-text-tertiary">
            <MergeVerdictGlyph kind="note" className="mt-0.5" />
            <span className="min-w-0 break-words">{note}</span>
          </li>
        ))}
      </ul>
      {hidden > 0 ? (
        <Button
          variant="link"
          size="none"
          className="mt-1 ml-5 text-xs"
          aria-controls={listId}
          aria-expanded={false}
          onClick={() => setShowAll(true)}
        >
          Show {hidden} more
        </Button>
      ) : null}
    </div>
  )
}

export function DetailFacts({
  page,
  checks,
  activity,
}: {
  readonly page: ChangeRequestPageDetail
  readonly checks: readonly ChangeRequestCheck[] | null
  readonly activity: ChangeRequestActivity | null
}) {
  const { detail } = page
  const reviewers = detailReviewers({
    author: detail.author,
    requested: detail.requestedReviewers ?? [],
    activity,
  })
  const labels = detail.labels ?? []
  const finished = detail.state === 'merged' || detail.state === 'closed'
  return (
    <dl className="mt-2 space-y-1.5 text-xs @xl/header:mt-3">
      <FactRow
        folds
        name="Reviewers"
        action={canSetReviewers(page) ? <ReviewerPicker page={page} /> : null}
      >
        {reviewers.length === 0 ? (
          <span className="leading-5 text-text-tertiary">{finished ? 'None' : 'None yet'}</span>
        ) : (
          <ul className="flex min-h-5 flex-wrap items-center gap-x-3 gap-y-1">
            {reviewers.map((reviewer) => (
              <Reviewer key={reviewer.login} reviewer={reviewer} />
            ))}
          </ul>
        )}
      </FactRow>
      <FactRow folds name="Labels" action={canSetLabels(page) ? <LabelPicker page={page} /> : null}>
        {labels.length === 0 ? (
          <span className="leading-5 text-text-tertiary">None</span>
        ) : (
          <ul className="flex flex-wrap items-center gap-1">
            {labels.map((label) => (
              <Label key={label.name} label={label} />
            ))}
          </ul>
        )}
      </FactRow>
      <ClosesRow page={page} />
      {/* A merged or closed request merges no more; its badge says which it is. */}
      {finished ? null : (
        <FactRow name="Merge">
          <div className="leading-5">
            <Blockers page={page} checks={checks} />
          </div>
        </FactRow>
      )}
    </dl>
  )
}
