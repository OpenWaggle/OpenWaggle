import type {
  ActionCatalog,
  ActionCatalogEdit,
  PreparationReview,
  ProjectTaskDiscovery,
} from '@shared/types/action-definitions'
import { Context } from 'effect'
import type { Effect } from 'effect/Effect'

/**
 * Project identity is its registered root; a linked worktree of a repository resolves to the main
 * checkout's (ADR 0073), which holds the private and shared definitions. The workspace is where
 * task references resolve and where the Session runs, never a source of definitions.
 */
export interface ActionCatalogScope {
  readonly projectPath: string
  readonly workspacePath: string
}

export interface ActionCatalogServiceShape {
  readonly read: (scope: ActionCatalogScope) => Effect<ActionCatalog, Error>
  readonly edit: (
    scope: ActionCatalogScope,
    revision: string,
    edit: ActionCatalogEdit,
  ) => Effect<ActionCatalog, Error>
  /** Host-only compensation for a failed workspace snapshot save. */
  readonly restorePreparationReview: (
    scope: ActionCatalogScope,
    granted: PreparationReview,
    previous: PreparationReview | undefined,
  ) => Effect<ActionCatalog, Error>
  /**
   * The workspace's tasks. A saved task it leaves out on purpose, such as a script in a folder
   * that is not a declared workspace package, comes back in `refused` with its reason.
   */
  readonly discover: (scope: ActionCatalogScope) => Effect<ProjectTaskDiscovery, Error>
}

export class ActionCatalogService extends Context.Service<
  ActionCatalogService,
  ActionCatalogServiceShape
>()('@openwaggle/ActionCatalogService') {}
