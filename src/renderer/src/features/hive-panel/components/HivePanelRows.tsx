import type { InfiniteData, UseInfiniteQueryResult } from '@tanstack/react-query'
import type { HiveSession } from '@/queries/session-hive-contract'
import type { hiveTreeMembers, hiveTreeRoot } from '@/queries/session-hive-tree'
import { type HiveTreePage } from '@/queries/session-hive-tree'
import type { HiveRunningSelection } from '../lib/hive-running-filter'
import type { buildHiveTreeModel } from '../lib/hive-tree-model'
import { type HiveStatusOf } from '../lib/hive-tree-model'
import { buildHiveTreeItems, type HiveTreeItem } from '../lib/hive-tree-structure'
import { useHivePanelViewStore } from '../state/hive-panel-view-store'
import { HiveRunningRows } from './HiveRunningOnly'
import { HiveColumnHeader, HiveStateView } from './HiveStateView'
import { HiveTreeView } from './HiveTreeView'

type HiveTreeQuery = UseInfiniteQueryResult<InfiniteData<HiveTreePage>>

export function HivePanelRows({
  root,
  members,
  running,
  query,
  model,
  currentSessionId,
  onOpen,
  statusOf,
}: {
  readonly root: HiveSession | null
  readonly members: readonly HiveSession[]
  readonly running: HiveRunningSelection | null
  readonly query: HiveTreeQuery
  readonly model: ReturnType<typeof buildHiveTreeModel>
  readonly currentSessionId: string
  readonly onOpen: (sessionId: string) => void
  readonly statusOf: HiveStatusOf
}) {
  const view = useHivePanelViewStore((state) => state.view)
  if (running !== null && root !== null) {
    return (
      <HiveRunningRows
        root={root}
        selection={running}
        partial={query.hasNextPage}
        currentSessionId={currentSessionId}
        onOpen={onOpen}
        statusOf={statusOf}
      />
    )
  }
  return (
    <>
      {root !== null ? <HiveColumnHeader /> : null}
      {view === 'tree' ? (
        <HiveTreeBody
          root={root}
          members={members}
          currentSessionId={currentSessionId}
          onOpen={onOpen}
          statusOf={statusOf}
        />
      ) : (
        <HiveStateView
          model={model}
          currentSessionId={currentSessionId}
          partial={query.hasNextPage}
          onOpen={onOpen}
        />
      )}
      {root !== null && model.memberCount === 0 && !query.isFetching ? (
        <p className="px-2 py-1.5 text-xs text-text-tertiary">No Workers yet.</p>
      ) : null}
    </>
  )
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
