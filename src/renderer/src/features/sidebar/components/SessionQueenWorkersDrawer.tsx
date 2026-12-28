import type { SessionId } from '@shared/types/brand'
import type { SessionStatus } from '@shared/types/session-status'
import { useInfiniteQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { ArrowUpRight, Loader2 } from 'lucide-react'
import {
  pendingSessionChanges,
  useSessionRemovalStore,
  useSessionStatusStore,
} from '@/features/sessions/state'
import type { HiveSession } from '@/queries/session-hive-contract'
import { hiveMemberNextActor, hiveNextActorGroup } from '@/queries/session-hive-next-actor'
import { sessionHiveTreeQueryOptions } from '@/queries/session-hive-tree'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { openSessionHivePanel } from './open-session-hive-panel'

const MAX_INLINE_WORKERS = 5

interface ActionableWorkerItem {
  readonly session: HiveSession
  readonly needsYou: boolean
  readonly statusLabel: string
}

function isRunningWorker(session: HiveSession, liveStatus: SessionStatus | undefined) {
  if (liveStatus !== undefined) {
    return (
      liveStatus === 'working' || liveStatus === 'connecting' || liveStatus === 'waggle-running'
    )
  }
  return (
    session.latestRun?.status === 'active' ||
    session.latestRun?.status === 'starting' ||
    session.latestRun?.status === 'stopping'
  )
}

/**
 * Actionable Workers for a Queen's inline sidebar drawer (CONTEXT.md, 2026-12-27):
 * lists ONLY Workers that currently matter — Needs you first, then Running Workers — never
 * closed or historical Workers.
 */
function selectActionableWorkers(
  members: readonly HiveSession[],
  statuses: ReadonlyMap<SessionId, SessionStatus>,
  phases: ReadonlyMap<SessionId, string>,
) {
  const needsYou: ActionableWorkerItem[] = []
  const running: ActionableWorkerItem[] = []

  for (const member of members) {
    if (member.archived === true) continue
    const liveStatus = statuses.get(member.id)
    const next = hiveMemberNextActor(member, liveStatus)
    const group = hiveNextActorGroup(next)
    if (group === 'needs-you') {
      const label =
        next?.reason === 'awaiting-approval'
          ? 'Needs approval'
          : next?.reason === 'awaiting-answer'
            ? 'Needs answer'
            : 'Stuck'
      needsYou.push({ session: member, needsYou: true, statusLabel: label })
      continue
    }
    if (isRunningWorker(member, liveStatus)) {
      const phase = phases.get(member.id)
      running.push({
        session: member,
        needsYou: false,
        statusLabel: phase ?? 'Running',
      })
    }
  }

  return [...needsYou, ...running].slice(0, MAX_INLINE_WORKERS)
}

export function SessionQueenWorkersDrawer({
  queenId,
  totalWorkers,
  onSelectSession,
}: {
  readonly queenId: SessionId
  readonly totalWorkers: number
  readonly onSelectSession: (id: SessionId) => void
}) {
  const statuses = useSessionStatusStore((state) => state.statuses)
  const phases = useSessionStatusStore((state) => state.phases)
  const navigate = useNavigate()
  const treeQuery = useInfiniteQuery(sessionHiveTreeQueryOptions(queenId))
  const members = treeQuery.data?.pages.flatMap((page) => page.members) ?? []
  // A Worker being archived or deleted leaves at the click, before the Host answers.
  const pending = pendingSessionChanges(members, useSessionRemovalStore())
  const shown = members.filter((member) => {
    const change = pending.get(String(member.id))
    return change !== 'archive' && change !== 'delete'
  })
  const total = Math.max(totalWorkers, members.length) - (members.length - shown.length)
  const actionable = selectActionableWorkers(shown, statuses, phases)

  function openHivePanel() {
    openSessionHivePanel(navigate, queenId)
  }

  return (
    <div
      data-qa="sidebar-queen-workers-drawer"
      className="relative z-10 mt-1 flex flex-col gap-0.5 rounded-md border border-border bg-bg p-1.5"
    >
      {treeQuery.isLoading ? (
        <div className="flex items-center gap-1.5 px-1 py-0.5 text-xs text-text-muted">
          <Loader2 aria-hidden="true" className="size-3 animate-spin" />
          <span>Loading active Workers…</span>
        </div>
      ) : treeQuery.isError ? (
        <div className="px-1 py-0.5 text-xs text-error-text">Could not load Workers</div>
      ) : actionable.length === 0 ? (
        <div className="px-1 py-0.5 text-xs text-text-muted">No Workers running or needing you</div>
      ) : (
        actionable.map((item) => (
          <Button
            key={String(item.session.id)}
            variant="unstyled"
            type="button"
            data-qa="sidebar-queen-worker-item"
            onClick={(event) => {
              event.stopPropagation()
              onSelectSession(item.session.id)
            }}
            className="flex w-full min-w-0 items-center gap-1.5 rounded px-1.5 py-0.5 text-left text-xs text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary"
          >
            <span
              aria-hidden="true"
              className={cn(
                'size-1.5 shrink-0 rounded-full',
                item.needsYou ? 'bg-warning' : 'bg-progress',
              )}
            />
            <span className="min-w-0 flex-1 truncate">{item.session.title}</span>
            <span
              className={cn(
                'shrink-0 font-semibold text-xs',
                item.needsYou ? 'text-warning' : 'text-progress',
              )}
            >
              {item.statusLabel}
            </span>
          </Button>
        ))
      )}
      <Button
        variant="unstyled"
        type="button"
        data-qa="sidebar-queen-open-hive"
        onClick={(event) => {
          event.stopPropagation()
          openHivePanel()
        }}
        className="mt-0.5 flex w-full items-center justify-between border-t border-border px-1.5 pt-1 text-left text-xs font-medium text-text-tertiary transition-colors hover:text-text-primary"
      >
        <span>{`Open Hive panel (${String(total)} total)`}</span>
        <ArrowUpRight aria-hidden="true" className="size-3 shrink-0" />
      </Button>
    </div>
  )
}
