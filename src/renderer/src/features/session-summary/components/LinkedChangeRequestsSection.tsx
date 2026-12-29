import type { SessionId } from '@shared/types/brand'
import type { SourceControlProviderInfo } from '@shared/types/git'
import { getChangeRequestTerminology } from '@shared/utils/source-control-presentation'
import { useSidebarChangeRequestStore } from '@/features/sidebar/state'
import { useSessionLinkedChangeRequests } from '@/queries/linked-change-requests'
import { useSessionLinkedIssues } from '@/queries/linked-issues'
import { useFocusHandoff } from '@/shared/hooks/useFocusHandoff'
import { ChangeRequestLinkRow, type ChangeRequestOpener } from './ChangeRequestLinkRow'
import { LinkChangeRequestControl } from './LinkChangeRequestControl'
import { LinkedChangeRequestRow } from './LinkedChangeRequestRow'
import { LinkedIssueRow } from './LinkedIssueRow'
import { LinkIssueControl } from './LinkIssueControl'
import { SessionSummaryPaginatedList, SessionSummarySection } from './SessionSummaryPrimitives'

export interface LinkedChangeRequestsSectionProps {
  readonly sessionId: SessionId
  /** The request the Session's branch has, from the VCS status; shown only if links fail. */
  readonly branchRequestUrl: string | null
  /** The Session remote's provider and host, or null when its folder has no known host. */
  readonly remote: SourceControlProviderInfo | null
  readonly expanded: boolean
  readonly onExpandedChange: (expanded: boolean) => void
  readonly opener: ChangeRequestOpener
}

/** The disclosure button that heads the section, where focus goes when its last row leaves. */
function sectionTrigger(element: HTMLElement) {
  return element.closest('section')?.querySelector<HTMLElement>('button[aria-expanded]') ?? null
}

/**
 * The Session Summary's pull requests (CONTEXT.md, Linked change request): one row per request
 * linked to the Session, with its checks, review and watch, and a field to link another by
 * address. It is part of the Summary's lazy chunk, never the chat's first paint. A Session whose folder
 * has no known host shows it only once something is linked. When the Host cannot list links (an
 * older Host), the branch's request keeps the row it had before links existed.
 *
 * Until this Session's links are read, the sidebar's glyph says whether it has any (its row, or
 * the Sessions the last read saved): when it does, the heading and one row's place show from the
 * first paint, so the sections under it do not move when the rows arrive.
 */
function shouldHideLinkedSection(input: {
  readonly requestCount: number
  readonly issueCount: number
  readonly hasRemote: boolean
  readonly hasBranchUrl: boolean
  readonly expectsLinks: boolean
}) {
  return (
    input.requestCount === 0 &&
    input.issueCount === 0 &&
    !input.hasRemote &&
    !input.hasBranchUrl &&
    !input.expectsLinks
  )
}

export function LinkedChangeRequestsSection({
  sessionId,
  branchRequestUrl,
  remote,
  expanded,
  onExpandedChange,
  opener,
}: LinkedChangeRequestsSectionProps) {
  const { requests, loaded, error } = useSessionLinkedChangeRequests(sessionId)
  const linkedIssues = useSessionLinkedIssues(sessionId)
  const linkedHint = useSidebarChangeRequestStore(
    (state) =>
      state.rows.has(sessionId) ||
      state.issueRows.has(sessionId) ||
      state.linked?.has(sessionId) === true,
  )
  // A row that unlinks leaves; focus moves to the first row left, or the section's heading.
  const focus = useFocusHandoff<HTMLDivElement>({
    target: '[data-linked-change-request-open], [data-linked-issue-open]',
    fallback: sectionTrigger,
  })
  const expectsLinks = linkedHint && !loaded && error === null
  if (
    shouldHideLinkedSection({
      requestCount: requests.length,
      issueCount: linkedIssues.issues.length,
      hasRemote: remote !== null,
      hasBranchUrl: branchRequestUrl !== null,
      expectsLinks,
    })
  ) {
    return null
  }
  const terminology = getChangeRequestTerminology(remote?.id)
  const baseTitle = `${terminology.plural.charAt(0).toUpperCase()}${terminology.plural.slice(1)}`
  const title = linkedIssues.issues.length > 0 ? `${baseTitle} & issues` : baseTitle
  const totalCount = requests.length + linkedIssues.issues.length
  return (
    <SessionSummarySection
      id="change-requests"
      title={title}
      {...(loaded ? { count: totalCount } : {})}
      expanded={expanded}
      onExpandedChange={onExpandedChange}
    >
      <div ref={focus} className="space-y-1">
        {!loaded && error === null ? (
          // A compact row's height (two lines), so the first row takes its place without a jump.
          <p className="flex flex-col gap-0.5 px-2 py-1.5 text-sm text-text-tertiary">
            <span>Loading {terminology.plural}…</span>
            <span aria-hidden="true" className="h-4" />
          </p>
        ) : null}
        {error === null ? null : (
          <p role="alert" className="px-2 py-1.5 text-xs break-words text-error-text">
            {error}
          </p>
        )}
        {error !== null && branchRequestUrl !== null ? (
          <ChangeRequestLinkRow
            label={`View ${terminology.shortLabel}`}
            url={branchRequestUrl}
            remote={remote}
            opener={opener}
          />
        ) : null}
        <SessionSummaryPaginatedList
          items={requests}
          getKey={(request) => request.key}
          renderItem={(request) => (
            <LinkedChangeRequestRow request={request} sessionId={sessionId} opener={opener} />
          )}
        />
        {error === null ? (
          <LinkChangeRequestControl sessionId={sessionId} noun={terminology.singular} />
        ) : null}
        {linkedIssues.issues.length > 0 ? (
          <div className="mt-2 space-y-1 border-border-light border-t pt-2">
            <p className="px-2 text-xs font-medium text-text-tertiary">Issues</p>
            {linkedIssues.issues.map((issue) => (
              <LinkedIssueRow key={issue.key} issue={issue} sessionId={sessionId} />
            ))}
          </div>
        ) : null}
        {linkedIssues.error === null ? <LinkIssueControl sessionId={sessionId} /> : null}
      </div>
    </SessionSummarySection>
  )
}
