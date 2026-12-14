import type { SESSION_FOLDER_MISSING_CODE } from '../domain/session-worktree-messages'
import type { ActionCatalog, ActionCatalogEdit, ProjectTaskDiscovery } from './action-definitions'
import type { ActionOutputSnapshot, ActionRun } from './action-runs'
import type { PreparationOperation, WorkspacePreparation } from './workspace-preparation'
import type { WorktreeRemovalPreview, WorktreeUsage } from './worktree-usage'

/** The Host derives the workspace from the Session; clients cannot supply an arbitrary cwd. */
export interface ActionManagementScope {
  readonly projectPath: string
  readonly sessionId?: string
  readonly workspaceId?: string
}

export type ActionManagementOperation =
  | PreparationOperation
  | { readonly type: 'retained-preparation' }
  | { readonly type: 'catalog' }
  | { readonly type: 'discover' }
  | { readonly type: 'edit'; readonly revision: string; readonly edit: ActionCatalogEdit }
  | { readonly type: 'runs' }
  | {
      readonly type: 'start'
      readonly actionId: string
      readonly requestId: string
      readonly expectedExecutionKey?: string
      readonly restartRunId?: string
    }
  | { readonly type: 'output'; readonly runId: string; readonly afterOffset: number }
  | { readonly type: 'stop'; readonly runId: string }
  /** Settings > Worktrees: which Session uses each worktree and what blocks its removal. */
  | { readonly type: 'worktree-usage' }
  | { readonly type: 'worktree-removal-preview'; readonly path: string }

export interface ActionManagementRequest {
  readonly scope: ActionManagementScope
  readonly operation: ActionManagementOperation
}

export type ActionManagementResult =
  | { readonly type: 'preparation'; readonly preparation: WorkspacePreparation | null }
  | {
      readonly type: 'retained-preparation'
      readonly workspaces: readonly {
        readonly path: string
        readonly preparation: WorkspacePreparation
        /** The checkout at this path cannot be matched to the recorded preparation generation. */
        readonly generationMismatch?: boolean
        /** Why, in the words worktree removal uses; the renderer has a generic fallback. */
        readonly generationMismatchMessage?: string
      }[]
    }
  | { readonly type: 'catalog'; readonly catalog: ActionCatalog }
  /** A catalog or discovery read in a Session folder that no longer exists, with the Host's sentence. */
  | { readonly type: typeof SESSION_FOLDER_MISSING_CODE; readonly message: string }
  | { readonly type: 'discovery'; readonly discovery: ProjectTaskDiscovery }
  | { readonly type: 'runs'; readonly runs: readonly ActionRun[] }
  | { readonly type: 'worktree-usage'; readonly worktrees: readonly WorktreeUsage[] }
  | ({ readonly type: 'worktree-removal-preview' } & WorktreeRemovalPreview)
  | { readonly type: 'run'; readonly run: ActionRun }
  | { readonly type: 'output'; readonly output: ActionOutputSnapshot }
  /**
   * A catalog, discovery, runs or preparation read for a Session that has no Workspace: it was
   * deleted, or never bound to one. The Host's sentence comes with it.
   */
  | { readonly type: 'no-workspace'; readonly message: string }
