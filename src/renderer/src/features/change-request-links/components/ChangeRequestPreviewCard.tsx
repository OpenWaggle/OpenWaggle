import type {
  LinkedChangeRequestIdentity,
  LinkedChangeRequestProviderId,
} from '@shared/types/linked-change-request'
import { CircleCheck, CircleDashed, CirclePause, CircleX, Link2, MessageSquare } from 'lucide-react'
import type { ReactNode } from 'react'
import type { LinkedChangeRequestView } from '@/queries/linked-change-request-view'
import {
  type ChangeRequestGlyphState,
  ChangeRequestStateGlyph,
  changeRequestNumber,
  changeRequestStateLabel,
} from './ChangeRequestStateGlyph'

const FACT_ICON = 'mt-0.5 size-3.5 shrink-0'

/** The hosts whose name a card leaves out: every other host shows before the repository. */
const WELL_KNOWN_HOSTS: readonly string[] = ['github.com', 'gitlab.com', 'source.tanstack.com']

/**
 * Where the request lives: `acme/app` on github.com, gitlab.com and source.tanstack.com, the host
 * before it anywhere else (`github.acme.com/acme/app`), and the host alone when the address names
 * no repository.
 */
function repositoryLabel(host: string | null, repository: string | null) {
  if (host === null || WELL_KNOWN_HOSTS.includes(host)) return repository
  return repository === null ? host : `${host}/${repository}`
}

/**
 * Repository, number and state, on one line that truncates the repository first. A plain link (a
 * host OpenWaggle has no reader for) shows the link glyph and no state, as the Summary's row does.
 */
function PreviewHeading({
  state,
  plainLink,
  repository,
  number,
  provider,
}: {
  readonly state: ChangeRequestGlyphState
  readonly plainLink: boolean
  readonly repository: string | null
  readonly number: number | null
  readonly provider: LinkedChangeRequestProviderId | null
}) {
  const label = plainLink ? null : changeRequestStateLabel(state)
  return (
    <div className="flex min-w-0 items-center gap-1.5 text-xs text-text-tertiary">
      {plainLink ? (
        <Link2 aria-hidden="true" className="size-3.5 shrink-0 text-text-tertiary" />
      ) : (
        <ChangeRequestStateGlyph state={state} />
      )}
      {repository === null ? null : (
        <span className="min-w-0 truncate" title={repository}>
          {repository}
        </span>
      )}
      {number === null ? null : (
        <span className="shrink-0">{changeRequestNumber(provider, number)}</span>
      )}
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

const WAITING_ICON = <CirclePause aria-hidden="true" className={`${FACT_ICON} text-warning`} />

/** Running checks, and those that wait for a person's approval (a workflow run's, say). */
function pendingText(checks: LinkedChangeRequestView['checks']) {
  const running = checks.pending - checks.waiting
  return [
    ...(checks.waiting > 0 ? [`${checks.waiting} waiting for approval`] : []),
    ...(running > 0 ? [`${running} ${running === 1 ? 'check' : 'checks'} running`] : []),
    `${checks.passed} passed`,
  ].join(', ')
}

function checksText(checks: LinkedChangeRequestView['checks']) {
  const texts: Record<ChecksState, () => string> = {
    failing: () => {
      const total = checks.failed + checks.passed + checks.pending
      const names = checks.failedNames.length > 0 ? `: ${checks.failedNames.join(', ')}` : ''
      return `${checks.failed} of ${total} checks failed${names}`
    },
    pending: () => pendingText(checks),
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
  const heading = (
    <PreviewHeading
      state={view.state}
      plainLink={view.provider === null}
      repository={repositoryLabel(view.host, view.repository)}
      number={view.number}
      provider={view.provider}
    />
  )
  if (view.provider === null) {
    return (
      <div className="min-w-0">
        {heading}
        <p className="mt-1 text-xs text-text-secondary">
          Linked to this session as a plain link. OpenWaggle cannot read requests on this host.
        </p>
      </div>
    )
  }
  const review = view.reviewDecision === null ? null : REVIEW_FACTS[view.reviewDecision]
  // A merged or closed request's failed checks are history, not work.
  const finished = view.state === 'merged' || view.state === 'closed'
  const checks = finished && view.checks.state === 'failing' ? null : view.checks
  return (
    <div className="min-w-0">
      {heading}
      <p className="mt-1 line-clamp-3 text-sm font-medium leading-snug break-words text-text-primary">
        {view.title ?? 'Title not read yet'}
      </p>
      <ul className="mt-2 flex flex-col gap-1 text-xs text-text-secondary">
        {checks === null ? null : (
          <Fact
            icon={
              checks.state === 'pending' && checks.waiting > 0
                ? WAITING_ICON
                : CHECK_ICONS[checks.state]
            }
          >
            {checksText(checks)}
          </Fact>
        )}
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
 * What a request the Session does not link says under its heading. Its host is GitHub's only when
 * the Host says so (Settings may name GitHub Enterprise hosts this window does not know), so a
 * request's address on another host promises nothing either way.
 */
function unlinkedText(readable: boolean, canLink: boolean) {
  if (!canLink) return 'Not linked to this session.'
  return readable
    ? 'Not linked to this session. Right-click to link it and follow its checks and reviews here.'
    : 'Not linked to this session. Right-click to link it.'
}

/**
 * A request the Session does not link: only what its address says. Nothing is read from the host
 * for it, so a link in an agent's answer never spends the host's rate limit. An address with a
 * request's shape shows the request glyph with no state; any other, the link glyph.
 */
export function UnlinkedRequestPreview({
  identity,
  canLink,
}: {
  readonly identity: LinkedChangeRequestIdentity
  readonly canLink: boolean
}) {
  return (
    <div className="min-w-0">
      <PreviewHeading
        state={null}
        plainLink={identity.number === null}
        repository={repositoryLabel(
          identity.host,
          identity.owner === null || identity.repository === null
            ? null
            : `${identity.owner}/${identity.repository}`,
        )}
        number={identity.number}
        provider={identity.provider}
      />
      <p className="mt-1 text-xs text-text-secondary">
        {unlinkedText(identity.provider !== null, canLink)}
      </p>
    </div>
  )
}
