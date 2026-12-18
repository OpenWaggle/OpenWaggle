import { useState } from 'react'
import type { HiveSession } from '@/queries/session-hive-contract'
import type { HiveRunningSelection } from '../lib/hive-running-filter'
import type { HiveStatusOf } from '../lib/hive-tree-model'
import { buildHiveTreeItems } from '../lib/hive-tree-structure'
import { HiveShowAllButton } from './HivePanelToolbar'
import { HiveColumnHeader } from './HiveStateView'
import { HiveTreeView } from './HiveTreeView'

/**
 * The tree under the Running only filter (#639): the Queen, each running Worker under its parent,
 * and greyed the members between them. It is built from the live statuses on every render, so a
 * Worker that finishes leaves at once and one that starts appears. Every row starts expanded, so
 * a parent collapsed in the full tree cannot hide a running Worker; what is collapsed here is
 * forgotten with the filter.
 */
function HiveRunningTree({
  root,
  selection,
  currentSessionId,
  onOpen,
  statusOf,
}: {
  readonly root: HiveSession
  readonly selection: HiveRunningSelection
  readonly currentSessionId: string | null
  readonly onOpen: (sessionId: string) => void
  readonly statusOf: HiveStatusOf
}) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set())
  const items = buildHiveTreeItems({
    root,
    members: selection.members,
    // An archived parent on a running Worker's path keeps its place, greyed.
    showArchived: true,
    collapsed,
    statusOf,
    contextIds: selection.contextIds,
  })
  return (
    <>
      <HiveColumnHeader />
      <HiveTreeView
        items={items}
        currentSessionId={currentSessionId}
        onOpen={onOpen}
        onToggle={(item) => {
          const id = String(item.session.id)
          setCollapsed((current) => {
            const next = new Set(current)
            if (item.expanded === true) next.add(id)
            else next.delete(id)
            return next
          })
        }}
      />
    </>
  )
}

/** The Running only filter with nothing running: it says so instead of an empty table (#639). */
function HiveNoWorkersRunning({ partial }: { readonly partial: boolean }) {
  return (
    <div
      data-qa="hive-no-workers-running"
      className="flex flex-col items-center gap-2 px-4 py-6 text-center text-xs text-text-tertiary"
    >
      <p>
        {partial ? 'No Workers running among those loaded.' : 'No Workers are running right now.'}
      </p>
      <HiveShowAllButton />
    </div>
  )
}

/** The Hive panel's rows under the Running only filter (#639). */
export function HiveRunningRows({
  partial,
  ...tree
}: {
  readonly root: HiveSession
  readonly selection: HiveRunningSelection
  readonly partial: boolean
  readonly currentSessionId: string | null
  readonly onOpen: (sessionId: string) => void
  readonly statusOf: HiveStatusOf
}) {
  if (tree.selection.runningIds.size === 0) return <HiveNoWorkersRunning partial={partial} />
  return <HiveRunningTree {...tree} />
}
