import type { SessionId } from '@shared/types/brand'
import {
  CircleCheck,
  CircleDashed,
  CircleX,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  Link2,
  type LucideIcon,
  MessageSquare,
} from 'lucide-react'
import { useState } from 'react'
import type { LinkedChangeRequestView } from '@/queries/linked-change-request-view'
import { useLinkedChangeRequestActions } from '@/queries/linked-change-requests'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { providerSiteLabel } from '../model/change-request-attention'
import {
  isFinished,
  isPlainLink,
  type LinkedChangeRequestFact,
  type LinkedChangeRequestGlyphKind,
  linkedChangeRequestDescription,
  linkedChangeRequestFacts,
  linkedChangeRequestReference,
  linkedChangeRequestSource,
  linkedChangeRequestState,
  linkedChangeRequestTitle,
} from '../model/linked-change-request-presentation'
import { type ChangeRequestOpener, isAlternateClick, openAt } from './ChangeRequestLinkRow'
import { ChangeRequestWatchToggle } from './ChangeRequestWatchToggle'
import { LinkedChangeRequestMenu } from './LinkedChangeRequestMenu'

const GLYPHS: Readonly<Record<LinkedChangeRequestGlyphKind, LucideIcon>> = {
  open: GitPullRequest,
  draft: GitPullRequestDraft,
  merged: GitMerge,
  closed: GitPullRequestClosed,
  unread: GitPullRequest,
  link: Link2,
}

const FACT_ICONS: Readonly<Partial<Record<LinkedChangeRequestFact['key'], LucideIcon>>> = {
  failed: CircleX,
  pending: CircleDashed,
  passed: CircleCheck,
  comments: MessageSquare,
}

/** `roomy` is the Linked items panel: the repository, who linked it, and failed checks by name. */
export type LinkedChangeRequestRowLayout = 'compact' | 'roomy'

function Fact({
  fact,
  roomy,
}: {
  readonly fact: LinkedChangeRequestFact
  readonly roomy: boolean
}) {
  const Icon = FACT_ICONS[fact.key]
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-1', fact.tone)} title={fact.title}>
      {Icon === undefined ? null : <Icon aria-hidden="true" className="size-3 shrink-0" />}
      <span className="truncate">{roomy || Icon === undefined ? fact.long : fact.short}</span>
    </span>
  )
}

/**
 * The row's second line starts with where the request is. A plain link's title is its address, and
 * a request with no title is titled by its repository and number, so neither repeats it there.
 */
function whereText(request: LinkedChangeRequestView, reference: string, roomy: boolean) {
  if (isPlainLink(request)) return request.host === null ? null : `Opens on ${request.host}`
  if (!request.title) return null
  return roomy && request.repository !== null ? `${request.repository} ${reference}` : reference
}

function RowText({
  request,
  roomy,
}: {
  readonly request: LinkedChangeRequestView
  readonly roomy: boolean
}) {
  const title = linkedChangeRequestTitle(request)
  const reference = linkedChangeRequestReference(request)
  const where = whereText(request, reference, roomy)
  const facts = linkedChangeRequestFacts(request)
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span
        title={title}
        className={cn(
          'min-w-0 text-sm',
          roomy ? 'line-clamp-2 text-text-primary' : 'truncate text-text-secondary',
        )}
      >
        {title}
      </span>
      <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-text-tertiary">
        {where === null ? null : (
          <span className="min-w-0 max-w-full truncate" title={request.url}>
            {where}
          </span>
        )}
        {request.provider !== null && request.readAt === null ? <span>Not read yet</span> : null}
        {facts.map((fact) => (
          <Fact key={fact.key} fact={fact} roomy={roomy} />
        ))}
        {roomy ? <span className="truncate">{linkedChangeRequestSource(request)}</span> : null}
      </span>
      {roomy && request.checks.failedNames.length > 0 ? (
        <span className="flex min-w-0 flex-col text-xs text-text-tertiary">
          {request.checks.failedNames.map((name) => (
            <span key={name} className="truncate" title={name}>
              {name}
            </span>
          ))}
        </span>
      ) : null}
    </span>
  )
}

/** Which provider site names the request's page: GitHub and GitLab by name, any other by host. */
function siteLabel(request: LinkedChangeRequestView) {
  const provider =
    request.provider === 'github' || request.provider === 'gitlab' ? request.provider : null
  return providerSiteLabel(provider, request.url)
}

function alternateDestination(request: LinkedChangeRequestView, opener: ChangeRequestOpener) {
  if (isPlainLink(request) || opener.destination === null) return null
  const inApp = opener.destination === 'website'
  return {
    label: inApp ? 'Open in OpenWaggle' : siteLabel(request),
    inApp,
    open: () => openAt(opener, request.url, true),
  }
}

/**
 * One Linked change request (CONTEXT.md): its state glyph, title, number, checks, review and
 * unresolved comments. The row opens it where the person's Change request open destination says
 * (Cmd or Ctrl takes the other); its menu holds the other destination, Copy link and Unlink. A
 * request on a host with no driver is a plain link that opens on its site and is never watched.
 */
export function LinkedChangeRequestRow({
  request,
  sessionId,
  opener,
  layout = 'compact',
}: {
  readonly request: LinkedChangeRequestView
  readonly sessionId: SessionId
  readonly opener: ChangeRequestOpener
  readonly layout?: LinkedChangeRequestRowLayout
}) {
  const roomy = layout === 'roomy'
  const actions = useLinkedChangeRequestActions(sessionId)
  const [unlinking, setUnlinking] = useState(false)
  const [unlinkError, setUnlinkError] = useState<string | null>(null)
  const plain = isPlainLink(request)
  const state = linkedChangeRequestState(request)
  const Glyph = GLYPHS[state.glyph]
  const waiting = !plain && opener.destination === null
  const watchable = !plain && (request.watched || !isFinished(request))

  async function unlink() {
    setUnlinking(true)
    setUnlinkError(null)
    try {
      const result = await actions.unlink({ url: request.url })
      // A row that unlinked is gone; one that failed stays and says why.
      if (result.status === 'failed') setUnlinkError(result.message)
    } finally {
      setUnlinking(false)
    }
  }

  return (
    <div
      aria-busy={unlinking ? true : undefined}
      className={cn(
        'group flex min-w-0 flex-col rounded-md transition-colors hover:bg-bg-hover focus-within:bg-bg-hover',
        roomy && 'rounded-lg border border-border',
        unlinking && 'opacity-60',
      )}
    >
      <div className="flex min-w-0 items-center gap-1 pr-1">
        <Button
          variant="unstyled"
          data-linked-change-request-open=""
          className={cn(
            'flex min-w-0 flex-1 items-start gap-2 px-2 text-left aria-disabled:cursor-progress',
            roomy ? 'py-2' : 'py-1.5',
          )}
          aria-label={linkedChangeRequestDescription(request)}
          aria-disabled={waiting ? true : undefined}
          onClick={(event) => {
            if (plain) opener.openOnWebsite(request.url)
            else openAt(opener, request.url, isAlternateClick(event))
          }}
        >
          <span aria-hidden="true" className={cn('mt-0.5 shrink-0', state.tone)}>
            <Glyph className="size-4" />
          </span>
          <RowText request={request} roomy={roomy} />
        </Button>
        {watchable ? <ChangeRequestWatchToggle request={request} sessionId={sessionId} /> : null}
        <LinkedChangeRequestMenu
          request={request}
          alternate={alternateDestination(request, opener)}
          alwaysShown={roomy}
          onUnlink={() => void unlink()}
        />
      </div>
      <p role="status" className={unlinkError ? 'px-2 pb-1.5 text-xs text-error-text' : 'sr-only'}>
        {unlinkError ?? ''}
      </p>
    </div>
  )
}
