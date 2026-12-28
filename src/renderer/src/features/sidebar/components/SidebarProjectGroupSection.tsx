import type { SessionSummary } from '@shared/types/session'
import { lazy, Suspense } from 'react'
import {
  pendingBranchesCollapsed,
  useSessionBranchChangesStore,
  withPendingBranchChanges,
} from '@/features/sessions/state'
import { useLeavingRowFocus } from '@/shared/hooks/useLeavingRowFocus'
import { SIDEBAR_BRANCH_ROW_SELECTOR, type SidebarRowDensity } from '../constants/sidebar-layout'
import { buildSidebarBranchRows, sidebarSessionBranches } from '../lib/sidebar-branches'
import type { SidebarProjectGroup } from '../lib/sidebar-project-groups'
import type { SidebarStateCount } from '../lib/sidebar-row-state'
import type {
  SidebarBranchActions,
  SidebarProjectActions,
  SidebarProjectRenderState,
  SidebarSessionActions,
} from '../model'
import { useSidebarChangeRequestStore } from '../state/sidebar-change-request-store'
import { useSidebarViewStore } from '../state/sidebar-view-store'
import { SessionListItem } from './SessionListItem'
import { SidebarDraftRow } from './SidebarDraftRow'
import { SidebarProjectHeader } from './SidebarProjectHeader'

const LazySidebarBranchRows = lazy(() =>
  import('./SidebarBranchRows').then((module) => ({
    default: module.SidebarBranchRows,
  })),
)

const LazySidebarProjectMergedStrip = lazy(() =>
  import('./SidebarProjectMergedStrip').then((module) => ({
    default: module.SidebarProjectMergedStrip,
  })),
)

const LazySidebarParallelWaggleGroup = lazy(() =>
  import('./SidebarParallelWaggleGroup').then((module) => ({
    default: module.SidebarParallelWaggleGroup,
  })),
)

interface ProjectGroupSectionProps {
  readonly group: SidebarProjectGroup
  readonly rollUp: readonly SidebarStateCount[]
  readonly renderState: SidebarProjectRenderState
  readonly displayProjectName: (path: string) => string
  readonly projectActions: SidebarProjectActions
  readonly sessionActions: SidebarSessionActions
  readonly branchActions: SidebarBranchActions
}

/**
 * A Session's branch rows and their disclosure, with the archives, renames and collapses the Host
 * has not settled applied: they show from the click (`sidebar-branch-actions`).
 */
function useSessionBranchDisclosure(session: SessionSummary, state: SidebarProjectRenderState) {
  const changes = useSessionBranchChangesStore()
  const branches = withPendingBranchChanges(
    session.id,
    sidebarSessionBranches(session, state.activeSessionTree),
    changes,
  )
  const visibleBranchCount = branches.filter((branch) => branch.archived !== true).length
  const hasDraftBranch = state.draftBranch?.sessionId === session.id
  const branchesCollapsed = pendingBranchesCollapsed(
    session.id,
    session.treeUiState?.branchesSidebarCollapsed === true,
    changes,
  )

  return {
    branches,
    hasDisclosure: visibleBranchCount > 1 && !hasDraftBranch,
    rowsCollapsed: branchesCollapsed && !hasDraftBranch,
  }
}

function ProjectSessionRows({
  group,
  projectLabel,
  state,
  sessionActions,
  branchActions,
  onNewSession,
}: {
  readonly group: SidebarProjectGroup
  readonly projectLabel: string
  readonly state: SidebarProjectRenderState
  readonly sessionActions: SidebarSessionActions
  readonly branchActions: SidebarBranchActions
  readonly onNewSession: (path: string) => void
}) {
  const density = useSidebarViewStore((state) => state.rowDensity.projects)
  const showDraftSession = state.draftSessionProjectPath === group.projectPath

  if (group.sessions.length === 0 && group.parallelWaggleGroups.length === 0 && !showDraftSession) {
    // A project can empty out because every session it has is pinned. Saying so beats
    // "No sessions", which would read as data loss right after pinning the last one.
    const label =
      group.hoistedPinnedCount > 0
        ? `${group.hoistedPinnedCount} session${group.hoistedPinnedCount === 1 ? '' : 's'} pinned above`
        : 'No sessions'
    return <div className="px-4 py-1.5 text-xs text-text-muted">{label}</div>
  }

  return (
    <div className={density === 'oneline' ? 'space-y-0.5' : 'space-y-1'}>
      {showDraftSession ? (
        <SidebarDraftRow
          title="New session"
          label={`Draft session in ${projectLabel}`}
          density={density}
          current={state.draftCurrent}
          onSelect={() => onNewSession(group.projectPath)}
        />
      ) : null}
      {group.parallelWaggleGroups.length > 0 ? (
        <Suspense fallback={null}>
          {group.parallelWaggleGroups.map((parallelWaggleGroup) => (
            <LazySidebarParallelWaggleGroup
              key={parallelWaggleGroup.id}
              group={parallelWaggleGroup}
              activeSessionId={
                state.activeSessionId === null ? null : String(state.activeSessionId)
              }
              onSelectSession={sessionActions.select}
            />
          ))}
        </Suspense>
      ) : null}
      {group.sessions.map((session) => (
        <ProjectSessionRow
          key={String(session.id)}
          session={session}
          state={state}
          sessionActions={sessionActions}
          branchActions={branchActions}
          density={density}
        />
      ))}
    </div>
  )
}

/** How one project row is emphasized: the open Session, its Queen's Hive home, or neither. */
function projectRowHighlight(session: SessionSummary, state: SidebarProjectRenderState) {
  if (session.id === state.activeSessionId) return 'active' as const
  if (state.activeHiveRootId !== null && String(session.id) === state.activeHiveRootId) {
    return 'hive-home' as const
  }
  return 'none' as const
}

/** The Session's own row button, where focus goes when its last branch row leaves. */
function sessionRowButton(container: HTMLDivElement | null) {
  return container?.querySelector<HTMLElement>('[data-qa="sidebar-row-title-line"] button') ?? null
}

function ProjectSessionRow({
  session,
  state,
  sessionActions,
  branchActions,
  density,
}: {
  readonly session: SessionSummary
  readonly state: SidebarProjectRenderState
  readonly sessionActions: SidebarSessionActions
  readonly branchActions: SidebarBranchActions
  readonly density: SidebarRowDensity
}) {
  const disclosure = useSessionBranchDisclosure(session, state)
  const branchRows = buildSidebarBranchRows({
    session,
    branches: disclosure.branches,
    activeSessionTree: state.activeSessionTree,
    activeBranchId:
      (session.id === state.activeSessionId ? state.activeBranchId : session.lastActiveBranchId) ??
      null,
    branchesCollapsed: disclosure.rowsCollapsed,
    draftBranch: state.draftBranch,
  })
  // An archived branch leaves at the click: its row's actions hand focus to the next branch's.
  const focus = useLeavingRowFocus<HTMLDivElement>({
    rows: SIDEBAR_BRANCH_ROW_SELECTOR,
    fallback: sessionRowButton,
  })

  return (
    <div {...focus} data-sidebar-session-group>
      <SessionListItem
        session={session}
        highlight={projectRowHighlight(session, state)}
        variant="project"
        actions={sessionActions}
        density={density}
        branchDisclosure={{
          visible: disclosure.hasDisclosure,
          collapsed: disclosure.rowsCollapsed,
          onToggle: () => branchActions.toggle(session.id, !disclosure.rowsCollapsed),
        }}
        workerAttention={state.workerAttentionOf(String(session.id))}
      />
      {branchRows.length > 0 ? (
        <Suspense fallback={null}>
          <LazySidebarBranchRows
            sessionId={String(session.id)}
            rows={branchRows}
            actions={branchActions}
          />
        </Suspense>
      ) : null}
    </div>
  )
}

export function SidebarProjectGroupSection({
  group,
  rollUp,
  renderState,
  displayProjectName,
  projectActions,
  sessionActions,
  branchActions,
}: ProjectGroupSectionProps) {
  const projectLabel = displayProjectName(group.projectPath)
  const collapsed = renderState.isProjectCollapsed(group.projectPath)
  const hasChangeRequests = useSidebarChangeRequestStore((state) => state.rows.size > 0)

  return (
    <section className="mb-2">
      <SidebarProjectHeader
        group={group}
        projectLabel={projectLabel}
        isCurrentProject={group.projectPath === renderState.projectPath}
        collapsed={collapsed}
        rollUp={rollUp}
        actions={projectActions}
      />
      {collapsed ? null : (
        <>
          {hasChangeRequests ? (
            <Suspense fallback={null}>
              <LazySidebarProjectMergedStrip
                sessions={group.sessions}
                activeSessionId={
                  renderState.activeSessionId === null ? null : String(renderState.activeSessionId)
                }
                {...(renderState.isOnSidebarPage === undefined
                  ? {}
                  : { isOnSidebarPage: renderState.isOnSidebarPage })}
                stateOf={renderState.stateOf}
                workerAttentionOf={renderState.workerAttentionOf}
                onArchiveSession={sessionActions.archive}
              />
            </Suspense>
          ) : null}
          <ProjectSessionRows
            group={group}
            projectLabel={projectLabel}
            state={renderState}
            sessionActions={sessionActions}
            branchActions={branchActions}
            onNewSession={projectActions.newSession}
          />
        </>
      )}
    </section>
  )
}
