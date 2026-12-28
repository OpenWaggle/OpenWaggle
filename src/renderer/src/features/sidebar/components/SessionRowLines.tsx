import type { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { ChessQueen, PictureInPicture2 } from 'lucide-react'
import { lazy, Suspense } from 'react'
import { useIsSessionPoppedOut } from '@/features/session-pop-out'
import type { SessionTitleRenameController } from '@/features/session-title'
import { cn } from '@/shared/lib/cn'
import { formatCompactRelativeTime } from '@/shared/lib/format'
import type { SidebarRowDensity } from '../constants/sidebar-layout'
import type { useSessionRowStatus } from '../hooks/useSessionRowStatus'
import type { QueenWorkerAttention } from '../lib/worker-attention'
import { useSidebarViewStore } from '../state/sidebar-view-store'
import { SessionCardTopStrip, SessionCompactRightStatus } from './SessionRowCardZones'
import { SessionRowChangeRequest } from './SessionRowChangeRequest'
import { SessionRowTitle } from './SessionRowParts'
import { SessionRowTelemetryBar } from './SessionRowTelemetryBar'

const LazySessionQueenWorkersDrawer = lazy(() =>
  import('./SessionQueenWorkersDrawer').then((module) => ({
    default: module.SessionQueenWorkersDrawer,
  })),
)

export interface SessionRowLinesLayout {
  readonly density: SidebarRowDensity
  readonly foldedIdle: boolean
  readonly isActive: boolean
}

export interface SessionRowLinesMeta {
  readonly projectLabel: string
  readonly shortcutIndex: number | null
  readonly workerAttention: QueenWorkerAttention
  readonly showLineageParent: boolean
  readonly descriptionId: string
  readonly descriptionText: string | undefined
}

export interface SessionRowLinesWorkers {
  readonly expanded: boolean
  readonly onToggle: (() => void) | null
}

/**
 * A Session row's content across all three flush densities (`oneline`, `compact`, `card`) plus
 * auto-folded quiet idle rows (ADR 0093, 2026-12-27 amendment).
 */
export function SessionRowLines({
  session,
  status,
  layout,
  rename,
  onSelectSession,
  meta,
  workers,
}: {
  readonly session: SessionSummary
  readonly status: ReturnType<typeof useSessionRowStatus>
  readonly layout: SessionRowLinesLayout
  readonly rename: SessionTitleRenameController
  readonly onSelectSession: (id: SessionId) => void
  readonly meta: SessionRowLinesMeta
  readonly workers: SessionRowLinesWorkers
}) {
  const prefs = useSidebarViewStore((state) => state.rowDisplayPrefs)
  const onSelect = () => onSelectSession(session.id)
  const isOneLine = layout.density === 'oneline' || layout.foldedIdle
  const emphasizeTitle = status.isInFlight || status.isAttention || status.state === 'completed'

  if (isOneLine) {
    return (
      <span className="flex min-w-0 flex-1 flex-col">
        <SessionRowTitle
          isActive={layout.isActive}
          isInFlight={emphasizeTitle}
          session={session}
          rename={rename}
          onSelect={onSelect}
          trailing={
            <SessionRowOneLineTail
              session={session}
              workerAttention={meta.workerAttention}
              showChangeRequest={prefs.showChangeRequest}
            />
          }
          descriptionId={meta.descriptionId}
        />
        <span id={meta.descriptionId} hidden>
          {meta.descriptionText ?? ''}
        </span>
      </span>
    )
  }

  const queenWorkerCount = session.lineage?.role === 'queen' ? session.lineage.directWorkerCount : 0

  return (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      {layout.density === 'card' ? (
        <SessionCardTopStrip session={session} status={status} prefs={prefs} onSelect={onSelect} />
      ) : null}

      <SessionRowTitle
        isActive={layout.isActive}
        isInFlight={emphasizeTitle}
        session={session}
        rename={rename}
        onSelect={onSelect}
        {...(layout.density === 'compact'
          ? {
              trailing: (
                <SessionCompactRightStatus
                  session={session}
                  status={status}
                  prefs={prefs}
                  onSelect={onSelect}
                />
              ),
            }
          : {})}
      />

      <SessionRowTelemetryBar
        session={session}
        prefs={prefs}
        projectLabel={meta.projectLabel}
        shortcutIndex={meta.shortcutIndex}
        workerAttention={meta.workerAttention}
        showLineageParent={meta.showLineageParent}
        workersExpanded={workers.expanded}
        onToggleWorkers={workers.onToggle}
      />

      {workers.expanded && queenWorkerCount > 0 ? (
        <Suspense fallback={null}>
          <LazySessionQueenWorkersDrawer
            queenId={session.id}
            totalWorkers={queenWorkerCount}
            onSelectSession={onSelectSession}
          />
        </Suspense>
      ) : null}
    </span>
  )
}

function SessionRowOneLineTail({
  session,
  workerAttention,
  showChangeRequest,
}: {
  readonly session: SessionSummary
  readonly workerAttention: QueenWorkerAttention
  readonly showChangeRequest: boolean
}) {
  const poppedOut = useIsSessionPoppedOut(session.id)
  return (
    <span
      data-qa="sidebar-row-one-line-tail"
      className="flex flex-none items-center gap-1.5 text-xs text-text-tertiary leading-normal"
    >
      <QueenWorkerCount session={session} attention={workerAttention} />
      {poppedOut ? (
        <span
          data-qa="sidebar-row-popped-out"
          role="img"
          aria-label="Popped out"
          title="Popped out"
          className="grid size-3.5 shrink-0 place-items-center text-accent"
        >
          <PictureInPicture2 aria-hidden="true" className="size-3" />
        </span>
      ) : null}
      <span data-qa="sidebar-row-when" className="flex-none tabular-nums">
        {formatCompactRelativeTime(session.updatedAt)}
      </span>
      {showChangeRequest ? <SessionRowChangeRequest session={session} detailed={false} /> : null}
    </span>
  )
}

function QueenWorkerCount({
  session,
  attention,
}: {
  readonly session: SessionSummary
  readonly attention: QueenWorkerAttention
}) {
  const lineage = session.lineage
  if (lineage?.role !== 'queen') return null
  const workers = lineage.directWorkerCount
  const needYou = attention.needYou
  const label =
    needYou > 0
      ? `${String(needYou)} ${needYou === 1 ? 'Worker needs' : 'Workers need'} you`
      : `Queen Session with ${String(workers)} direct ${workers === 1 ? 'Worker' : 'Workers'}`
  const count = needYou > 0 ? needYou : workers

  return (
    <span
      data-qa="sidebar-row-worker-count"
      data-attention={needYou > 0 ? 'true' : undefined}
      role="img"
      aria-label={label}
      title={label}
      className={cn(
        'inline-flex shrink-0 items-center gap-0.5 tabular-nums',
        needYou > 0 ? 'font-semibold text-warning' : 'text-text-tertiary',
      )}
    >
      <ChessQueen aria-hidden="true" className="size-3.5" />
      {count > 0 ? <span>{count}</span> : null}
    </span>
  )
}
