import { SessionId } from '@shared/types/brand'
import type { InfiniteData, UseInfiniteQueryResult } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { ChessQueen, X } from 'lucide-react'
import { useSessionStatusStore } from '@/features/sessions/state'
import {
  type HiveTreePage,
  hiveTreeMembers,
  hiveTreeRoot,
  useSessionHiveTreeQuery,
} from '@/queries/session-hive-tree'
import type { HiveSession } from '@/queries/session-hive-contract'
import { RIGHT_PANEL_NEEDS_A_HIVE } from '@/shared/lib/right-panel-catalog'
import { navigateKeepingRequestedPanel } from '@/shared/lib/session-switch-panel'
import { Button } from '@/shared/ui/Button'
import { hiveAgentCounts } from '../lib/hive-agent-presentation'
import {
  isHiveMemberRunning,
  isLiveSessionRunning,
  selectHiveRunningWorkers,
} from '../lib/hive-running-filter'
import { buildHiveTreeModel, type HiveStatusOf } from '../lib/hive-tree-model'
import { buildHiveTreeItems, type HiveTreeItem } from '../lib/hive-tree-structure'
import { useHiveRunningOnlyFor, useHivePanelViewStore } from '../state/hive-panel-view-store'
import { HivePanelToolbar } from './HivePanelToolbar'
import { HivePendingReportsTray } from './HivePendingReportsTray'
import { HiveRunningRows } from './HiveRunningOnly'
import { HiveColumnHeader, HiveStateView, loadedCount } from './HiveStateView'
import { HiveTreeView } from './HiveTreeView'

export interface HivePanelProps {
  readonly sessionId: string | null
  /**
   * Whether the Session is in a Hive, by the rule the Panel rail uses (its summary's lineage). It
   * decides where the panel applies; the tree read only fills the rows (#547). Null while it is
   * not known yet (the Session is in no catalog and its tree has not landed): the panel loads.
   */
  readonly sessionInHive: boolean | null
  readonly onClose: () => void
}

/** One page of the Hive tree query, for passing query state to a subcomponent. */
type HiveTreeQuery = UseInfiniteQueryResult<InfiniteData<HiveTreePage>>

/**
 * The Hive panel: every Session of the current Hive from its Queen down, at any depth (ADR 0051).
 *
 * It is the home of Worker Sessions that are not Pinned. Its default view is a tree, each Worker
 * under the Session that spawned it; "By next actor" groups the same rows by who acts next (issue 380).
 * Opening a member from it navigates with the panel still requested, so the user can move across
 * the Hive without the panel closing.
 */
export function HivePanel({ sessionId, sessionInHive, onClose }: HivePanelProps) {
  const query = useSessionHiveTreeQuery(sessionId, sessionInHive === true)
  const root = hiveTreeRoot(query.data?.pages)
  const members = hiveTreeMembers(query.data?.pages)
  // Live statuses keep a parked request and a starting Run current between Hive reads.
  const statuses = useSessionStatusStore((state) => state.statuses)
  const statusOf = (id: string) => statuses.get(SessionId(id))
  const model = buildHiveTreeModel({ root, members, currentSessionId: sessionId, statusOf })
  const view = useHivePanelViewStore((state) => state.view)
  const running = useHiveRunningSelection(root, members, statusOf)
  const navigate = useNavigate()
  const partial = query.hasNextPage

  function openSession(target: string) {
    // Moving across the Hive keeps this panel open rather than the member's remembered one.
    navigateKeepingRequestedPanel(() => {
      void navigate({
        to: '/sessions/$sessionId',
        params: { sessionId: target },
        search: (previous) => ({ ...previous, panel: 'hive' as const }),
      })
    })
  }

  // A Session switch opens a remembered Hive panel at once (#547); where it cannot apply, it says so.
  const outsideHive = sessionId === null || sessionInHive === false
  if (outsideHive || query.isPending) {
    return <HivePanelPlaceholder outsideHive={outsideHive} onClose={onClose} />
  }

  const rows =
    running !== null && root !== null ? (
      <HiveRunningRows
        root={root}
        selection={running}
        partial={partial}
        currentSessionId={sessionId}
        onOpen={openSession}
        statusOf={statusOf}
      />
    ) : (
      <>
        {root !== null ? <HiveColumnHeader /> : null}
        {view === 'tree' ? (
          <HiveTreeBody
            root={root}
            members={members}
            currentSessionId={sessionId}
            onOpen={openSession}
            statusOf={statusOf}
          />
        ) : (
          <HiveStateView
            model={model}
            currentSessionId={sessionId}
            partial={partial}
            onOpen={openSession}
          />
        )}
        {root !== null && model.memberCount === 0 && !query.isFetching ? (
          <p className="px-2 py-1.5 text-xs text-text-tertiary">No Workers yet.</p>
        ) : null}
      </>
    )

  const currentSessionRunning = isCurrentHiveMemberRunning(root, members, sessionId, statusOf)

  return (
    <section className="flex h-full min-w-0 flex-col bg-diff-bg" aria-label="Hive">
      <HivePanelHeader memberCount={model.memberCount} partial={partial} onClose={onClose} />
      {root !== null ? (
        <HivePanelToolbar
          agents={hiveAgentCounts(root, members)}
          partial={partial}
          runningCount={running === null ? null : running.runningIds.size}
        />
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        <HiveTreeLoadState query={query} />
        {rows}
        <HiveLoadMore query={query} />
      </div>
      <HivePendingReportsTray
        onOpenSession={openSession}
        running={currentSessionRunning}
        sessionId={SessionId(sessionId)}
      />
    </section>
  )
}

function isCurrentHiveMemberRunning(
  root: HiveSession | null,
  members: readonly HiveSession[],
  sessionId: string,
  statusOf: HiveStatusOf,
) {
  const liveStatus = statusOf(sessionId)
  if (liveStatus !== undefined) return isLiveSessionRunning(liveStatus)
  const member =
    root !== null && String(root.id) === sessionId
      ? root
      : members.find((candidate) => String(candidate.id) === sessionId)
  return member !== undefined && isHiveMemberRunning(member, undefined)
}

/** The panel before it has rows: outside a Hive it says so, else the Hive is loading. */
function HivePanelPlaceholder({
  outsideHive,
  onClose,
}: {
  readonly outsideHive: boolean
  readonly onClose: () => void
}) {
  return (
    <section className="flex h-full min-w-0 flex-col bg-diff-bg" aria-label="Hive">
      <HivePanelHeader memberCount={0} partial={false} onClose={onClose} />
      {outsideHive ? (
        <p className="px-4 py-6 text-center text-xs text-text-tertiary">
          {RIGHT_PANEL_NEEDS_A_HIVE}
        </p>
      ) : (
        <output
          aria-label="Loading Hive"
          className="px-4 py-6 text-center text-xs text-text-tertiary"
        >
          Loading Hive…
        </output>
      )}
    </section>
  )
}

/**
 * The Running only filter's rows (#639), or null while it is off. A filter set for a Session
 * outside this Hive, as after moving to another Hive with the panel open, leaves the whole Hive.
 */
function useHiveRunningSelection(
  root: HiveSession | null,
  members: readonly HiveSession[],
  statusOf: HiveStatusOf,
) {
  const scopeId = useHiveRunningOnlyFor()
  if (scopeId === null || root === null) return null
  const inHive =
    String(root.id) === scopeId || members.some((member) => String(member.id) === scopeId)
  return inHive ? selectHiveRunningWorkers({ root, members, scopeId, statusOf }) : null
}

/** The tree view with the panel's remembered collapsed rows and archived toggle. */
function HiveTreeBody({
  root,
  members,
  currentSessionId,
  onOpen,
  statusOf,
}: {
  readonly root: ReturnType<typeof hiveTreeRoot>
  readonly members: ReturnType<typeof hiveTreeMembers>
  readonly currentSessionId: string | null
  readonly onOpen: (sessionId: string) => void
  readonly statusOf: HiveStatusOf
}) {
  const showArchived = useHivePanelViewStore((state) => state.showArchived)
  const collapsed = useHivePanelViewStore((state) => state.collapsed)
  const setCollapsed = useHivePanelViewStore((state) => state.setCollapsed)
  const items = buildHiveTreeItems({
    root,
    members,
    showArchived,
    collapsed: new Set(Object.keys(collapsed)),
    statusOf,
  })
  return (
    <HiveTreeView
      items={items}
      currentSessionId={currentSessionId}
      onOpen={onOpen}
      onToggle={(item: HiveTreeItem) =>
        setCollapsed(String(item.session.id), item.expanded === true)
      }
    />
  )
}

function HivePanelHeader({
  memberCount,
  partial,
  onClose,
}: {
  readonly memberCount: number
  /** More pages of the Hive exist, so the count covers only those read so far. */
  readonly partial: boolean
  readonly onClose: () => void
}) {
  return (
    <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3">
      <ChessQueen aria-hidden="true" className="size-3.5 text-accent" />
      <span className="flex-1 text-sm font-medium text-text-primary">Hive</span>
      {/* The whole Hive at every depth, unlike the Session Summary's direct-Worker count. */}
      {memberCount > 0 ? (
        <span className="text-xs text-text-tertiary">
          {loadedCount(memberCount, partial)} {memberCount === 1 && !partial ? 'Worker' : 'Workers'}{' '}
          in this Hive
        </span>
      ) : null}
      <Button
        type="button"
        variant="unstyled"
        aria-label="Close Hive panel"
        onClick={onClose}
        className="flex size-7 items-center justify-center rounded-md text-text-muted transition-colors hover:bg-bg-hover hover:text-text-secondary"
      >
        <X aria-hidden="true" className="size-3.5" />
      </Button>
    </div>
  )
}

/**
 * Pages after the first: a failed page is retried here, in place, so the rows already shown stay
 * and no second "Retry" competes with the initial-load alert.
 */
function HiveLoadMore({ query }: { readonly query: HiveTreeQuery }) {
  if (!query.hasNextPage) return null
  const failed = query.isFetchNextPageError
  return (
    <Button
      variant="unstyled"
      className={
        failed ? 'px-2 py-1 text-sm text-warning' : 'px-2 py-1 text-sm text-text-secondary'
      }
      disabled={query.isFetching}
      onClick={() => void query.fetchNextPage()}
    >
      {failed ? 'Could not load more Workers \u2014 Retry' : 'Load more Workers'}
    </Button>
  )
}

/** The initial load only: once rows are shown, a failure belongs to the page that failed. */
function HiveTreeLoadState({ query }: { readonly query: HiveTreeQuery }) {
  if (!query.isError || query.data !== undefined) return null
  return (
    <div role="alert" className="px-2 py-2 text-sm text-text-secondary">
      <p>Unable to load this Hive.</p>
      <Button
        variant="unstyled"
        onClick={() => void query.refetch()}
        className="text-xs text-accent"
      >
        Retry Hive
      </Button>
    </div>
  )
}
