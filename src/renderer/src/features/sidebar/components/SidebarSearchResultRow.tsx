import { SessionId } from '@shared/types/brand'
import type { LinkedChangeRequestGlyph } from '@shared/types/linked-change-request'
import type { SessionSummary } from '@shared/types/session'
import { findChangeRequestSearchMatch } from '@shared/utils/change-request-search-match'
import { GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft } from 'lucide-react'
import { useState } from 'react'
import { useSessionPrefetchIntent } from '@/features/chat/hooks'
import { SessionTitleInput, useSessionTitleRename } from '@/features/session-title'
import { cn } from '@/shared/lib/cn'
import { formatCompactRelativeTime } from '@/shared/lib/format'
import { Button } from '@/shared/ui/Button'
import { useSessionGitBranch } from '../hooks/useSessionGitIndicators'
import { useSessionRowStatus } from '../hooks/useSessionRowStatus'
import { sessionRowMenuState } from '../lib/session-row-menu-state'
import type { SidebarSessionActions } from '../model'
import { usePinnedSessionsStore } from '../state/pinned-sessions-store'
import { useSidebarChangeRequestStore } from '../state/sidebar-change-request-store'
import { useSidebarFilterStore } from '../state/sidebar-filter-store'
import { useSidebarViewStore } from '../state/sidebar-view-store'
import { SessionItemContextMenu } from './SessionItemContextMenu'
import { SessionRowGlyph } from './SessionRowParts'

interface SidebarSearchResultRowProps {
  readonly session: SessionSummary
  readonly optionId: string
  readonly highlighted: boolean
  readonly current: boolean
  readonly placeLabel: string
  readonly actions: SidebarSessionActions
  readonly onHighlight: () => void
}

function workerParentTitle(session: SessionSummary) {
  if (session.lineage?.role !== 'worker') return null
  return session.lineage.parentTitle ?? null
}

function searchRowSurfaceClass(input: {
  readonly current: boolean
  readonly highlighted: boolean
  readonly isAttention: boolean
  readonly showTint: boolean
}) {
  if (input.current) return 'border-border-light bg-bg-active'
  if (input.highlighted) return 'border-border-light bg-bg-hover'
  return cn(
    input.isAttention && input.showTint
      ? 'sidebar-card-needs-me'
      : 'border-border bg-bg-tertiary/60 hover:border-border-light hover:bg-bg-hover',
    input.isAttention && !input.showTint ? 'shadow-[inset_2.5px_0_0_var(--row-color)]' : null,
  )
}

function changeRequestBadgeStyle(state: LinkedChangeRequestGlyph['state']) {
  if (state === 'merged') return { Icon: GitMerge, tone: 'text-review', word: 'Merged' }
  if (state === 'draft') {
    return { Icon: GitPullRequestDraft, tone: 'text-neutral', word: 'Draft' }
  }
  if (state === 'closed') {
    return { Icon: GitPullRequestClosed, tone: 'text-error-text', word: 'Closed' }
  }
  if (state === 'open') return { Icon: GitPullRequest, tone: 'text-success', word: 'Open' }
  return { Icon: GitPullRequest, tone: 'text-text-tertiary', word: '' }
}

/**
 * The request a result shows: the one the query matched, which is why the Session is listed, else
 * the Session's main request. Null when the Session links none, or when the person hides requests
 * on rows and none matched.
 */
function useShownChangeRequest(session: SessionSummary, rowsShowRequests: boolean) {
  const row = useSidebarChangeRequestStore((state) => state.rows.get(session.id))
  const query = useSidebarFilterStore((state) => state.query)
  if (row === undefined) return null
  const matched = findChangeRequestSearchMatch(row.requests, query)
  if (matched === null && !rowsShowRequests) return null
  return { request: matched?.request ?? row.main, matched: matched !== null, count: row.count }
}

/**
 * Read-only change-request badge for combobox `role="option"` rows: never nests an interactive
 * `<button>` or `<HoverCard>` inside the option button. A request the query matched shows in place
 * of the main one, with its title as the badge's tooltip (#702).
 */
function SearchResultChangeRequestBadge({
  session,
  rowsShowRequests,
}: {
  readonly session: SessionSummary
  readonly rowsShowRequests: boolean
}) {
  const shown = useShownChangeRequest(session, rowsShowRequests)
  if (shown === null) return null
  const { request, count } = shown
  const badge = changeRequestBadgeStyle(request.state)
  const prefix = request.provider === 'gitlab' ? '!' : '#'
  const num = request.number === null ? '' : `${prefix}${String(request.number)}`
  const words = [num, badge.word].filter(Boolean).join(' ')
  return (
    <span
      data-qa="sidebar-search-change-request"
      data-matched={shown.matched ? '' : undefined}
      title={
        shown.matched ? [num, request.title].filter(Boolean).join(' ') || undefined : undefined
      }
      className="inline-flex shrink-0 items-center gap-1 text-xs tabular-nums text-text-tertiary"
    >
      <badge.Icon aria-hidden="true" className={cn('size-3 shrink-0', badge.tone)} />
      {words !== '' || count > 1 ? (
        <span>
          {words}
          {count > 1 ? `${words === '' ? '' : ' '}+${String(count - 1)}` : ''}
        </span>
      ) : null}
    </span>
  )
}

function SearchResultRowContent({
  session,
  status,
  current,
  place,
  gitBranch,
}: {
  readonly session: SessionSummary
  readonly status: ReturnType<typeof useSessionRowStatus>
  readonly current: boolean
  readonly place: string
  readonly gitBranch: string | null
}) {
  const prefs = useSidebarViewStore((state) => state.rowDisplayPrefs)
  const emphasize = current || status.isInFlight || status.isAttention
  return (
    <>
      <span className="flex min-w-0 items-center gap-1.5">
        <SessionRowGlyph
          StatusIcon={status.StatusIcon}
          animateClass={status.animateClass}
          hasInterruptedRun={status.hasInterruptedRun}
        />
        <span
          data-qa="sidebar-search-result-title"
          className={cn(
            'min-w-0 flex-1 truncate font-medium text-sm leading-normal',
            emphasize ? 'text-text-primary' : 'text-text-secondary',
          )}
        >
          {session.title}
        </span>
        <span className="flex-none text-xs text-text-muted tabular-nums">
          {formatCompactRelativeTime(session.updatedAt)}
        </span>
      </span>
      <span className="flex min-w-0 items-center justify-between gap-2 text-xs text-text-tertiary">
        <span className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
          <span data-qa="sidebar-search-result-place" className="min-w-0 truncate">
            {place}
          </span>
          {prefs.showBranch && gitBranch !== null ? (
            <span className="min-w-0 truncate font-mono text-text-muted">{gitBranch}</span>
          ) : null}
        </span>
        <SearchResultChangeRequestBadge
          session={session}
          rowsShowRequests={prefs.showChangeRequest}
        />
      </span>
      {status.isInFlight && prefs.showTint ? (
        <span aria-hidden="true" className="sidebar-card-shimmer" />
      ) : null}
    </>
  )
}

/**
 * One row of the search list (ADR 0093, decision 11 + 2026-12-27 amendment), rendered in Compact
 * Card style so cross-project results stay scannable with their project/branch/PR metadata.
 */
export function SidebarSearchResultRow({
  session,
  optionId,
  highlighted,
  current,
  placeLabel,
  actions,
  onHighlight,
}: SidebarSearchResultRowProps) {
  const sessionId = SessionId(String(session.id))
  const status = useSessionRowStatus(sessionId, session)
  const gitBranch = useSessionGitBranch(session)
  const showTint = useSidebarViewStore((state) => state.rowDisplayPrefs.showTint)
  const rename = useSessionTitleRename(sessionId, session.title)
  const { isEditing, returnFocusRef, start: startRename } = rename
  const prefetch = useSessionPrefetchIntent({ sessionId, projectPath: session.projectPath })
  const isPinned = usePinnedSessionsStore((state) =>
    state.pins.some((pin) => String(pin.sessionId) === String(session.id)),
  )
  const [menuPosition, setMenuPosition] = useState<{ x: number; y: number } | null>(null)
  const parentTitle = workerParentTitle(session)
  const place = parentTitle === null ? placeLabel : `Spawned by ${parentTitle} · ${placeLabel}`
  const rowStyle: React.CSSProperties & { '--row-color': string } = {
    '--row-color': status.rowColorVar,
  }

  return (
    <>
      {isEditing ? (
        <div
          id={optionId}
          role="option"
          aria-selected={highlighted}
          tabIndex={-1}
          className="flex h-7 items-center px-2.5"
        >
          <SessionTitleInput rename={rename} className="font-medium text-sm leading-normal" />
        </div>
      ) : (
        <Button
          ref={returnFocusRef}
          variant="unstyled"
          type="button"
          id={optionId}
          role="option"
          tabIndex={-1}
          aria-selected={highlighted}
          aria-current={current ? 'true' : undefined}
          title={`${session.title} — ${place}`}
          data-qa="sidebar-search-result"
          data-session-id={sessionId}
          data-highlighted={highlighted}
          style={rowStyle}
          onMouseDown={(event) => event.preventDefault()}
          onMouseEnter={onHighlight}
          onPointerEnter={prefetch.onPointerEnter}
          onPointerLeave={prefetch.onPointerLeave}
          onClick={() => actions.select(sessionId)}
          onContextMenu={(event) => {
            event.preventDefault()
            setMenuPosition({ x: event.clientX, y: event.clientY })
          }}
          className={cn(
            'relative flex w-full flex-col gap-0.5 overflow-hidden rounded-lg border px-2.5 py-1.5 text-left transition-colors',
            searchRowSurfaceClass({
              current,
              highlighted,
              isAttention: status.isAttention,
              showTint,
            }),
          )}
        >
          <SearchResultRowContent
            session={session}
            status={status}
            current={current}
            place={place}
            gitBranch={gitBranch}
          />
        </Button>
      )}
      <SessionItemContextMenu
        open={menuPosition !== null}
        position={menuPosition ?? { x: 0, y: 0 }}
        sessionId={sessionId}
        state={sessionRowMenuState(session, isPinned)}
        actions={actions}
        commands={{ rename: startRename }}
        onClose={() => setMenuPosition(null)}
      />
    </>
  )
}
