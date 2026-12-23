import type { LinkedChangeRequestIdentity } from '@shared/types/linked-change-request'
import { CircleCheck, CircleDashed, CircleX, MessageSquare } from 'lucide-react'
import type { ReactNode } from 'react'
import type { LinkedChangeRequestView } from '@/queries/linked-change-request-view'
import {
  type ChangeRequestGlyphState,
  ChangeRequestStateGlyph,
  changeRequestStateLabel,
} from './ChangeRequestStateGlyph'

const FACT_ICON = 'mt-0.5 size-3.5 shrink-0'

/** Repository, number and state, on one line that truncates the repository first. */
function PreviewHeading({
  state,
  repository,
  number,
}: {
  readonly state: ChangeRequestGlyphState
  readonly repository: string | null
  readonly number: number | null
}) {
  const label = changeRequestStateLabel(state)
  return (
    <div className="flex min-w-0 items-center gap-1.5 text-xs text-text-tertiary">
      <ChangeRequestStateGlyph state={state} />
      {repository === null ? null : (
        <span className="min-w-0 truncate" title={repository}>
          {repository}
        </span>
      )}
      {number === null ? null : <span className="shrink-0">#{number}</span>}
      {label === null ? null : (
        <>
          <span aria-hidden="true">·</span>
          <span className="shrink-0">{label}</span>
        </>
      )}
    </div>
  )
}

function Fact({ icon, children }: { readonly icon: ReactNode; readonly children: ReactNode }) {
  return (
    <li className="flex min-w-0 items-start gap-1.5">
      {icon}
      <span className="min-w-0 break-words">{children}</span>
    </li>
  )
}

type ChecksState = LinkedChangeRequestView['checks']['state']
type ReviewDecision = LinkedChangeRequestView['reviewDecision']

/*
 * Lookups rather than ts-match: the change request chunk takes no module the first load has
 * (`model/chunk-peers.ts`), and a `Record` over the union is as exhaustive.
 */
const CHECK_ICONS: Record<ChecksState, ReactNode> = {
  failing: <CircleX aria-hidden="true" className={`${FACT_ICON} text-error-text`} />,
  pending: <CircleDashed aria-hidden="true" className={`${FACT_ICON} text-text-tertiary`} />,
  passing: <CircleCheck aria-hidden="true" className={`${FACT_ICON} text-success`} />,
  none: <CircleDashed aria-hidden="true" className={`${FACT_ICON} text-text-tertiary`} />,
  unknown: <CircleDashed aria-hidden="true" className={`${FACT_ICON} text-text-tertiary`} />,
}

function checksText(checks: LinkedChangeRequestView['checks']) {
  const texts: Record<ChecksState, () => string> = {
    failing: () => {
      const total = checks.failed + checks.passed + checks.pending
      const names = checks.failedNames.length > 0 ? `: ${checks.failedNames.join(', ')}` : ''
      return `${checks.failed} of ${total} checks failed${names}`
    },
    pending: () => `${checks.pending} checks running, ${checks.passed} passed`,
    passing: () => `${checks.passed} checks passed`,
    none: () => 'No checks',
    unknown: () => 'Checks not read yet',
  }
  return texts[checks.state]()
}

const REVIEW_FACTS: Record<NonNullable<ReviewDecision>, { tone: string; text: string } | null> = {
  approved: { tone: 'text-success', text: 'Approved' },
  'changes-requested': { tone: 'text-error-text', text: 'Changes requested' },
  'review-required': { tone: 'text-text-tertiary', text: 'Review required' },
  none: null,
  unknown: null,
}

/** A request the Session links: what the Host last read of it. */
export function LinkedRequestPreview({ view }: { readonly view: LinkedChangeRequestView }) {
  const review = view.reviewDecision === null ? null : REVIEW_FACTS[view.reviewDecision]
  return (
    <div className="min-w-0">
      <PreviewHeading state={view.state} repository={view.repository} number={view.number} />
      <p className="mt-1 line-clamp-3 text-sm font-medium leading-snug break-words text-text-primary">
        {view.title ?? 'Title not read yet'}
      </p>
      <ul className="mt-2 flex flex-col gap-1 text-xs text-text-secondary">
        <Fact icon={CHECK_ICONS[view.checks.state]}>{checksText(view.checks)}</Fact>
        {review === null ? null : (
          <Fact
            icon={<MessageSquare aria-hidden="true" className={`${FACT_ICON} ${review.tone}`} />}
          >
            {review.text}
          </Fact>
        )}
      </ul>
    </div>
  )
}

/**
 * A request the Session does not link: only what its address says. Nothing is read from the host
 * for it, so a link in an agent's answer never spends the host's rate limit.
 */
export function UnlinkedRequestPreview({
  identity,
  canLink,
}: {
  readonly identity: LinkedChangeRequestIdentity
  readonly canLink: boolean
}) {
  const repository =
    identity.owner === null || identity.repository === null
      ? identity.host
      : `${identity.owner}/${identity.repository}`
  return (
    <div className="min-w-0">
      <PreviewHeading state={null} repository={repository} number={identity.number} />
      <p className="mt-1 text-xs text-text-secondary">
        {canLink
          ? 'Not linked to this session. Right-click to link it and follow its checks and reviews here.'
          : 'Not linked to this session.'}
      </p>
    </div>
  )
}
