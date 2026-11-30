import type { ActionCatalog } from '@shared/types/action-definitions'
import type { WorkspacePreparation } from '@shared/types/workspace-preparation'
import { actionInvocationLabel } from './native-action-display'

/** The profile a new worktree uses when the project has not chosen another (ADR 0038). */
export const DEFAULT_PREPARATION_PROFILE_ID = 'default'

type SetupDefinition = ActionCatalog['preparation'][number]

/**
 * What the Workspace setup section shows. Workspace setup is not a Project action (ADR 0073):
 * the view comes from the Session's saved snapshot and the project's catalog, never from the
 * actions list.
 */
export type WorkspaceSetupView =
  | { readonly kind: 'loading' }
  /** Neither the project nor the workspace has a setup, and there is no update to adopt. */
  | { readonly kind: 'none' }
  /**
   * Neither has a setup, but the project's profile changed (a cleanup, say) and the snapshot can
   * adopt it. There is nothing to run, so no Run setup.
   */
  | { readonly kind: 'update-only'; readonly revision: number }
  /** No Session is open, so only what each new worktree will run is known. */
  | { readonly kind: 'project'; readonly command: string }
  /** The workspace has no snapshot yet and the project has a setup to choose a profile for. */
  | { readonly kind: 'choose-profile' }
  /** The workspace's snapshot holds no setup and the project has one. */
  | {
      readonly kind: 'missing'
      readonly command: string
      readonly canAdopt: boolean
      readonly revision: number
    }
  | { readonly kind: 'snapshot'; readonly state: WorkspacePreparation; readonly command: string }

function setupOf(definitions: readonly SetupDefinition[], profileId: string | null) {
  return definitions.find(
    ({ definition }) =>
      definition.phase === 'setup' && (profileId === null || definition.profileId === profileId),
  )
}

/** The project's setup for a profile, else the default profile's, else any profile's. */
function projectSetup(catalog: ActionCatalog, profileId: string) {
  return (
    setupOf(catalog.preparation, profileId) ??
    setupOf(catalog.preparation, DEFAULT_PREPARATION_PROFILE_ID) ??
    setupOf(catalog.preparation, null)
  )
}

export function workspaceSetupView(input: {
  readonly catalog: ActionCatalog | undefined
  readonly inSession: boolean
  /** `null`: the Session has no snapshot. `undefined`: not read yet. */
  readonly preparation: WorkspacePreparation | null | undefined
}) {
  const { catalog, inSession, preparation } = input
  const saved = preparation ? setupOf(preparation.snapshot.definitions, null) : undefined
  if (preparation && saved) {
    return {
      kind: 'snapshot',
      state: preparation,
      command: actionInvocationLabel(saved.definition.invocation),
    } satisfies WorkspaceSetupView
  }
  if ((inSession && preparation === undefined) || !catalog) {
    return { kind: 'loading' } satisfies WorkspaceSetupView
  }
  // A workspace can only adopt its own profile's setup, so it never names another profile's.
  const configured = preparation
    ? setupOf(catalog.preparation, preparation.snapshot.profile.id)
    : projectSetup(catalog, DEFAULT_PREPARATION_PROFILE_ID)
  if (!configured) {
    return preparation?.updateAvailable
      ? ({ kind: 'update-only', revision: preparation.revision } satisfies WorkspaceSetupView)
      : ({ kind: 'none' } satisfies WorkspaceSetupView)
  }
  const command = actionInvocationLabel(configured.definition.invocation)
  if (preparation) {
    return {
      kind: 'missing',
      command,
      canAdopt: preparation.updateAvailable,
      revision: preparation.revision,
    } satisfies WorkspaceSetupView
  }
  return inSession
    ? ({ kind: 'choose-profile' } satisfies WorkspaceSetupView)
    : ({ kind: 'project', command } satisfies WorkspaceSetupView)
}
