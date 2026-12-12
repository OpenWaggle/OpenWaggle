// Heavy components stay out of this root index: the eager shell imports it for hooks, state and
// helpers, and re-exporting the settings, surfaces and editors here pulled them into the initial
// renderer graph (renderer-load B8). Import them from `@/features/project-actions/components`.
// Only light pieces are exported here: the always-mounted shell layout and effects, the
// composer's preparation choice, and the transcript's repair proposal card.

export { ActionPanelLayout } from './components/action-panel/ActionPanelLayout'
export {
  CommandRepairProposalCard,
  commandRepairProposalFrom,
} from './components/action-panel/CommandRepairProposalCard'
export { ProjectActionsBackgroundEffects } from './components/ProjectActionsBackgroundEffects'
export { WorktreePreparationChoice } from './components/WorktreePreparationChoice'
export { useHasActiveProjectActionRun } from './hooks/useHasActiveProjectActionRun'
export { useActionRuns } from './hooks/useNativeActions'
export { useProjectActionMutations, useProjectActions } from './hooks/useProjectActions'
export { useRunProjectAction } from './hooks/useRunProjectAction'
export { useWorkspaceActivityAvailable } from './hooks/useWorkspaceActivityAvailable'
export { useWorkspacePreparation } from './hooks/useWorkspacePreparation'
export { actionRunLabel } from './lib/native-action-display'
export { type WorkspaceSetupState, workspaceSetupState } from './lib/workspace-setup-state'
export {
  selectDraftWorkspacePreparation,
  validateDraftWorkspacePreparation,
} from './lib/prepare-draft-workspace'
export { createProjectActionCommandItems } from './lib/project-action-command-items'
export { projectActionUnknownWhenVariables } from './lib/project-action-model'
export { isProjectActionQueryAffected } from './lib/project-action-query-scope'
