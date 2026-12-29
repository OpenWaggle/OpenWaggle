import { SessionId } from '@shared/types/brand'
import type { LinkedChangeRequestGlyph } from '@shared/types/linked-change-request'
import type { LinkedIssueGlyph, SessionLinkedIssueSummary } from '@shared/types/linked-issue'
import { Archive, ExternalLink, Link } from 'lucide-react'
import { Fragment, type MouseEvent } from 'react'
import type {
  LinkedChangeRequestView,
  SessionChangeRequestRow,
} from '@/queries/linked-change-request-view'
import { useSessionLinkedChangeRequests } from '@/queries/linked-change-requests'
import { useSessionLinkedIssues } from '@/queries/linked-issues'
import { cn } from '@/shared/lib/cn'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { Button } from '@/shared/ui/Button'
import {
  changeRequestNoun,
  changeRequestNumberLabel,
  changeRequestPresentation,
  changeRequestSiteName,
  isPlainChangeRequestLink,
} from '../lib/change-request-glyph'
import {
  askInspectorFocus,
  type InspectorFocusTarget,
  settleInspectorFocus,
} from '@/features/change-request-inspector/model'
import { sidebarSessionActions } from '@/features/sidebar/lib'
import { useSidebarChangeRequestStore } from '@/features/sidebar/state'
import { type CardPlaceOpeners, ChangeRequestCardDetails } from './SessionChangeRequestCardDetails'
import { SessionIssueCardItem } from './SessionIssueCardItem'
import {
  openSessionChangeRequest,
  openSessionChangeRequestOnSite,
} from '../lib/session-change-request-destination'

interface CardOpeners extends CardPlaceOpeners {
  /** The title: the person's Change request open destination, the inspector by default. */
  readonly openAtDestination: (url: string) => void
  /** The number: the provider's own page, wherever web links open. */
  readonly openOnSite: (url: string) => void
  readonly copyLink: (url: string) => void
}

function useCardOpeners(sessionId: SessionId, projectPath: string | null, onClose: () => void) {
  const host = useSidebarChangeRequestStore((state) => state.host)
  function failed(cause: unknown) {
    host?.showError(ipcFailureMessage(cause, 'Could not open this request.'))
  }
  // A failed check's name and the comment count open the inspector at that place, whatever the
  // open destination says: the provider's page has no single place to land on.
  function openInInspector(url: string, target: InspectorFocusTarget) {
    onClose()
    if (host === null) return
    const request = { sessionId: String(sessionId), url, target }
    askInspectorFocus(request)
    host.openInApp(sessionId, url).catch((cause: unknown) => {
      // The inspector did not open: the next time it shows this request, it opens as usual.
      settleInspectorFocus(request)
      failed(cause)
    })
  }
  const openers: CardOpeners = {
    openAtDestination: (url) => {
      onClose()
      if (host) openSessionChangeRequest({ host, sessionId, projectPath, url }).catch(failed)
    },
    openOnSite: (url) => {
      onClose()
      openSessionChangeRequestOnSite({ sessionId, projectPath, url }).catch(failed)
    },
    openCheckLog: (url, checkName) => openInInspector(url, { kind: 'check-log', checkName }),
    openUnresolvedThread: (url) => openInInspector(url, { kind: 'unresolved-thread' }),
    copyLink: (url) => host?.copyLink(url),
  }
  return openers
}

/** The main request first, then the others in the order they were linked. */
function cardOrder(row: SessionChangeRequestRow) {
  return [row.main, ...row.requests.filter((request) => request.key !== row.main.key)]
}

/**
 * The hover card of a Session row's change request glyph: every request the Session links, each
 * with its state, title, number, review state, failed checks by name, unresolved comments and
 * watch. It draws from the row's summary at once and adds what only the Session's full links
 * carry (check names, comment counts, repository) when they arrive, so it does not jump.
 */
export function SessionChangeRequestCard({
  row,
  issueRow = null,
  projectPath,
  onClose,
}: {
  readonly row: SessionChangeRequestRow | null
  readonly issueRow?: SessionLinkedIssueSummary | null
  readonly projectPath: string | null
  readonly onClose: () => void
}) {
  const sessionId = row?.sessionId ?? issueRow?.sessionId ?? null
  const { requests, error } = useSessionLinkedChangeRequests(sessionId)
  const { issues: fullIssues } = useSessionLinkedIssues(issueRow === null ? sessionId : null)
  const views = new Map(requests.map((view) => [view.key, view]))
  const openers = useCardOpeners(sessionId ?? SessionId(''), projectPath, onClose)
  const merged = row?.main.state === 'merged'
  const issues: readonly LinkedIssueGlyph[] =
    issueRow !== null
      ? issueRow.issues
      : fullIssues.map((item) => ({
          key: item.key,
          url: item.identity.url,
          tracker: item.identity.tracker,
          repository:
            item.identity.owner !== null && item.identity.repository !== null
              ? `${item.identity.owner}/${item.identity.repository}`
              : null,
          number: item.identity.number,
          title: item.snapshot?.title ?? null,
          state: item.snapshot?.state ?? null,
          stateReason: item.snapshot?.stateReason ?? null,
          commentCount: item.snapshot?.commentCount ?? null,
        }))
  return (
    <div className="flex flex-col py-1.5">
      <p className="flex h-6.5 shrink-0 items-center px-3 font-semibold text-xs text-text-tertiary uppercase tracking-wider">
        Linked to this session
      </p>
      {/* One scroll container: a Session with many requests/issues scrolls here, the header stays. */}
      <ul className="max-h-80 overflow-y-auto overscroll-contain">
        {row === null
          ? null
          : cardOrder(row).map((request) => (
              <ChangeRequestCardItem
                key={request.key}
                request={request}
                view={views.get(request.key) ?? null}
                openers={openers}
              />
            ))}
        {issues.map((issue) => (
          <SessionIssueCardItem
            key={issue.key}
            issue={issue}
            onOpen={openers.openOnSite}
            onCopyLink={openers.copyLink}
          />
        ))}
      </ul>
      {error === null ? null : (
        <p role="status" className="px-3 pt-1 text-xs text-text-tertiary">
          {`Showing what the sidebar knows. ${error}`}
        </p>
      )}
      {merged && row !== null ? (
        <MergedFooter
          noun={changeRequestNoun(row.main.provider)}
          onArchive={() => {
            onClose()
            sidebarSessionActions()?.archive(row.sessionId)
          }}
        />
      ) : null}
    </div>
  )
}

function ChangeRequestCardItem({
  request,
  view,
  openers,
}: {
  readonly request: LinkedChangeRequestGlyph
  readonly view: LinkedChangeRequestView | null
  readonly openers: CardOpeners
}) {
  const state = changeRequestPresentation(request)
  const plainLink = isPlainChangeRequestLink(request)
  const number = changeRequestNumberLabel(request)
  const repository = view?.repository ?? null
  const reference = [repository, number].filter((part) => part !== null && part !== '').join(' ')
  // A plain link is never read: its title is its address, as the Summary's row shows it.
  const address = request.url.replace(/^https?:\/\//u, '').replace(/\/$/u, '')
  const title = plainLink
    ? address
    : (request.title ?? (reference === '' ? request.url : reference))
  const site = changeRequestSiteName(request)
  return (
    <li
      data-qa="change-request-card-item"
      className="flex gap-2 border-border-light px-3 py-2 not-first:border-t"
    >
      <state.Icon aria-hidden="true" className={cn('mt-0.5 size-3.5 shrink-0', state.tone)} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <Button
          variant="unstyled"
          title={title}
          onClick={(event: MouseEvent) => {
            // Cmd/Ctrl-click takes the provider's page, as the Summary's request rows do; a plain
            // link has no other place to open.
            if (plainLink || event.metaKey || event.ctrlKey) openers.openOnSite(request.url)
            else openers.openAtDestination(request.url)
          }}
          className={cn(
            'line-clamp-2 min-h-5 text-left font-medium text-sm text-text-primary leading-5 underline-offset-2 hover:underline',
            plainLink && 'wrap-anywhere',
          )}
        >
          {plainLink ? <BreaksAfterSlashes address={address} /> : title}
        </Button>
        <div className="flex min-w-0 items-start gap-1">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-text-tertiary">
            <Button
              variant="unstyled"
              title={`Open on ${site}`}
              aria-label={`${reference === '' || plainLink ? 'Open' : reference} on ${site}`}
              onClick={() => openers.openOnSite(request.url)}
              className="inline-flex min-h-5 min-w-0 items-center gap-1 text-accent underline-offset-2 hover:underline"
            >
              <span className="truncate">
                {plainLink ? `Opens on ${site}` : reference === '' ? site : reference}
              </span>
              <ExternalLink aria-hidden="true" className="size-3 shrink-0" />
            </Button>
            {state.word === '' ? null : (
              <span className={cn('shrink-0', state.tone)}>{state.word}</span>
            )}
            <ReviewWord decision={request.reviewDecision} />
          </div>
          {/* Its own column, so a full row of words never wraps it onto a line of its own. */}
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={`Copy link to ${number === '' ? address : number}`}
            title="Copy link"
            onClick={() => openers.copyLink(request.url)}
            className="shrink-0 text-text-tertiary"
          >
            <Link aria-hidden="true" className="size-3" />
          </Button>
        </div>
        <ChangeRequestCardDetails
          request={request}
          view={view}
          openers={plainLink ? null : openers}
        />
      </div>
    </li>
  )
}

function ReviewWord({
  decision,
}: {
  readonly decision: LinkedChangeRequestGlyph['reviewDecision']
}) {
  if (decision === 'approved') return <span className="shrink-0 text-success">Approved</span>
  if (decision === 'changes-requested') {
    return <span className="shrink-0 text-error-text">Changes requested</span>
  }
  if (decision === 'review-required') return <span className="shrink-0">Review required</span>
  return null
}

/** A merged main request offers to archive the Session; nothing archives by itself. */
function MergedFooter({
  noun,
  onArchive,
}: {
  readonly noun: string
  readonly onArchive: () => void
}) {
  return (
    <div className="mt-1 flex items-center justify-between gap-2 border-border-light border-t px-3 pt-2">
      <span className="min-w-0 text-xs text-text-tertiary">{`This session's ${noun} merged.`}</span>
      <Button
        variant="ghost"
        size="xs"
        leftIcon={<Archive aria-hidden="true" className="size-3.5" />}
        onClick={onArchive}
        className="min-h-6 shrink-0 text-text-secondary"
      >
        Archive session
      </Button>
    </div>
  )
}

/** An address that wraps after a `/`, not inside its number (`pull/1` then `2`). */
function BreaksAfterSlashes({ address }: { readonly address: string }) {
  const parts = address.split('/')
  // Each part's key is the address up to it, unique within one address.
  return parts.map((part, at) => {
    const upTo = parts.slice(0, at + 1).join('/')
    return (
      <Fragment key={upTo}>
        {at === 0 ? null : '/'}
        {at === 0 ? null : <wbr />}
        {part}
      </Fragment>
    )
  })
}
