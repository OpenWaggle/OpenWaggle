import type { SessionId } from '@shared/types/brand'
import type { SourceControlProviderInfo } from '@shared/types/git'
import { getChangeRequestTerminology } from '@shared/utils/source-control-presentation'
import { useSessionLinkedChangeRequests } from '@/queries/linked-change-requests'
import { useFocusHandoff } from '@/shared/hooks/useFocusHandoff'
import { ChangeRequestLinkRow, type ChangeRequestOpener } from './ChangeRequestLinkRow'
import { LinkChangeRequestControl } from './LinkChangeRequestControl'
import { LinkedChangeRequestRow } from './LinkedChangeRequestRow'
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
 */
export function LinkedChangeRequestsSection({
  sessionId,
  branchRequestUrl,
  remote,
  expanded,
  onExpandedChange,
  opener,
}: LinkedChangeRequestsSectionProps) {
  const { requests, loaded, error } = useSessionLinkedChangeRequests(sessionId)
  // A row that unlinks leaves; focus moves to the first row left, or the section's heading.
  const focus = useFocusHandoff<HTMLDivElement>({
    target: '[data-linked-change-request-open]',
    fallback: sectionTrigger,
  })
  if (requests.length === 0 && remote === null && branchRequestUrl === null) return null
  const terminology = getChangeRequestTerminology(remote?.id)
  const title = `${terminology.plural.charAt(0).toUpperCase()}${terminology.plural.slice(1)}`
  return (
    <SessionSummarySection
      id="change-requests"
      title={title}
      {...(loaded ? { count: requests.length } : {})}
      expanded={expanded}
      onExpandedChange={onExpandedChange}
    >
      <div ref={focus} className="space-y-1">
        {!loaded && error === null ? (
          <p className="flex min-h-8 items-center px-2 text-sm text-text-tertiary">
            Loading {terminology.plural}…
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
      </div>
    </SessionSummarySection>
  )
}
