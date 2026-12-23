import type { SessionSummary } from '@shared/types/session'
import type { SidebarProjectGroups } from '../lib/sidebar-project-groups'
import type { SidebarStateCount } from '../lib/sidebar-row-state'
import type {
  SidebarBranchActions,
  SidebarProjectActions,
  SidebarProjectRenderState,
  SidebarSessionActions,
} from '../model'
import { SidebarProjectGroupSection } from './SidebarProjectGroupSection'

interface SidebarProjectListProps {
  readonly sessionGroups: SidebarProjectGroups
  /** Roll-up per project, resolved once for the whole sidebar so counts cannot disagree. */
  readonly projectRollUp: (sessions: readonly SessionSummary[]) => readonly SidebarStateCount[]
  readonly renderState: SidebarProjectRenderState
  readonly displayProjectName: (path: string) => string
  readonly projectActions: SidebarProjectActions
  readonly sessionActions: SidebarSessionActions
  readonly branchActions: SidebarBranchActions
}

export function SidebarProjectList({
  sessionGroups,
  projectRollUp,
  renderState,
  displayProjectName,
  projectActions,
  sessionActions,
  branchActions,
}: SidebarProjectListProps) {
  // With no project the section shows only its heading (ADR 0093).
  return sessionGroups.projects.map((group) => (
    <SidebarProjectGroupSection
      key={group.projectPath}
      group={group}
      rollUp={projectRollUp([...group.sessions, ...group.parallelWaggleMemberSessions])}
      renderState={renderState}
      displayProjectName={displayProjectName}
      projectActions={projectActions}
      sessionActions={sessionActions}
      branchActions={branchActions}
    />
  ))
}
