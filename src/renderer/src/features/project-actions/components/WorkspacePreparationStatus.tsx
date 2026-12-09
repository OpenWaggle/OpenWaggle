import type { ActionCatalog } from '@shared/types/action-definitions'
import type { ActionManagementScope } from '@shared/types/action-management'
import type { WorkspacePreparation } from '@shared/types/workspace-preparation'
import { useId, useState } from 'react'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'
import { Button } from '@/shared/ui/Button'
import { useNativeActions } from '../hooks/useNativeActions'
import { useWorkspacePreparation } from '../hooks/useWorkspacePreparation'
import { actionInvocationLabel } from '../lib/native-action-display'
import {
  DEFAULT_PREPARATION_PROFILE_ID,
  type WorkspaceSetupView,
  workspaceSetupView,
} from '../lib/workspace-setup-view'
import { useActionPanelStore } from '../state/action-panel-store'
import { ProfileUpdateDisclosure } from './ProfileUpdateDisclosure'
import { type Mutation, PreparationSnapshotDetails } from './PreparationSnapshotDetails'
import { SetupCommand } from './SetupCommand'

export interface WorkspacePreparationStatusProps {
  readonly scope: ActionManagementScope
  /**
   * Where the section sits. Both render the same states; only the Project Actions panel says
   * so when nothing is configured, Session Summary stays out of the way.
   */
  readonly surface: 'panel' | 'summary'
  /** The Session runs in a managed worktree, not in the project's own checkout. */
  readonly worktree: boolean
}

const HELP_CLASS = 'text-xs leading-5 text-text-tertiary'

/**
 * The Workspace setup section (ADR 0073): what runs when OpenWaggle prepares this Session's
 * workspace, its status and its controls. Workspace setup is not a Project action, so the
 * Project Actions panel and Session Summary render this one component and cannot drift.
 */
export function WorkspacePreparationStatus(props: WorkspacePreparationStatusProps) {
  const { scope, surface, worktree } = props
  const catalog = useNativeActions(scope)
  const preparation = useWorkspacePreparation(scope)
  const view = workspaceSetupView({
    catalog: catalog.data,
    inSession: Boolean(scope.sessionId),
    preparation: preparation.data,
  })
  const error = preparation.mutation.error ?? preparation.error
  const showsSection = view.kind !== 'loading' && (view.kind !== 'none' || surface === 'panel')
  const state = preparation.data
  if (!showsSection && !error && !state?.catalogError) return null
  return (
    <section aria-label="Workspace setup" className="space-y-3 rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-medium text-text-secondary">Workspace setup</h3>
        {state && (catalog.data?.profiles.length ?? 0) > 1 ? (
          <span className="text-xs text-text-tertiary">{state.snapshot.profile.name}</span>
        ) : null}
      </div>
      <SetupBody
        view={view}
        scope={scope}
        worktree={worktree}
        catalog={catalog.data}
        mutation={preparation.mutation}
      />
      {state?.catalogError ? (
        <p role="alert" className="text-xs text-error-text">
          {catalogErrorSentence(state)}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-xs text-error-text">
          {ipcErrorMessage(error)}
        </p>
      ) : null}
    </section>
  )
}

/** A deleted Session folder is the Host's sentence alone; the snapshot cannot run there either. */
function catalogErrorSentence(state: WorkspacePreparation) {
  return state.catalogErrorCode === 'folder-missing'
    ? state.catalogError
    : `Current project configuration: ${state.catalogError} The saved workspace snapshot is still in use.`
}

function SetupBody(props: {
  readonly view: WorkspaceSetupView
  readonly scope: ActionManagementScope
  readonly worktree: boolean
  readonly catalog: ActionCatalog | undefined
  readonly mutation: Mutation
}) {
  const { view, scope, worktree, catalog, mutation } = props
  if (view.kind === 'loading') return null
  if (view.kind === 'none') return <NothingConfigured scope={scope} />
  if (view.kind === 'update-only') {
    return (
      <ProfileUpdateDisclosure
        busy={mutation.isPending}
        onAdopt={() =>
          mutation.mutate({ type: 'adopt-preparation', expectedRevision: view.revision })
        }
      />
    )
  }
  if (view.kind === 'project') {
    return (
      <>
        <SetupCommand command={view.command} />
        <p className={HELP_CLASS}>Runs in each new worktree before the agent’s first turn.</p>
      </>
    )
  }
  if (view.kind === 'choose-profile') {
    return <WorkspaceProfilePicker catalog={catalog} mutation={mutation} />
  }
  if (view.kind === 'missing') {
    return <MissingSetup view={view} worktree={worktree} mutation={mutation} />
  }
  return (
    <PreparationSnapshotDetails
      projectPath={scope.projectPath}
      multipleProfiles={(catalog?.profiles.length ?? 0) > 1}
      state={view.state}
      command={view.command}
      mutation={mutation}
    />
  )
}

function NothingConfigured({ scope }: { readonly scope: ActionManagementScope }) {
  return (
    <>
      <p className={HELP_CLASS}>
        Nothing runs when OpenWaggle creates a worktree for this project.
      </p>
      <Button
        onClick={() =>
          useActionPanelStore.getState().openPanel({
            kind: 'preparation',
            scope,
            phase: 'setup',
            profileId: DEFAULT_PREPARATION_PROFILE_ID,
            origin: 'session',
          })
        }
      >
        Set up new worktrees
      </Button>
    </>
  )
}

/** The snapshot holds no setup, so there is nothing to run until the user adopts the project's. */
function MissingSetup(props: {
  readonly view: Extract<WorkspaceSetupView, { kind: 'missing' }>
  readonly worktree: boolean
  readonly mutation: Mutation
}) {
  const { view, worktree, mutation } = props
  return (
    <>
      <p className="text-xs text-text-secondary">
        {worktree ? 'This worktree' : 'This checkout'} was created without setup.
      </p>
      <SetupCommand command={view.command} />
      {view.canAdopt ? (
        <>
          <Button
            disabled={mutation.isPending}
            onClick={() =>
              mutation.mutate({ type: 'adopt-preparation', expectedRevision: view.revision })
            }
          >
            Use the project’s setup
          </Button>
          <p className={HELP_CLASS}>It runs only when you choose Run setup.</p>
        </>
      ) : null}
    </>
  )
}

function WorkspaceProfilePicker({
  catalog,
  mutation,
}: {
  readonly catalog: ActionCatalog | undefined
  readonly mutation: Mutation
}) {
  const id = useId()
  const [profileId, setProfileId] = useState(DEFAULT_PREPARATION_PROFILE_ID)
  const setup = catalog?.preparation.find(
    ({ definition }) => definition.phase === 'setup' && definition.profileId === profileId,
  )
  return (
    <div className="space-y-3">
      <label htmlFor={id} className="block text-xs text-text-tertiary">
        Profile for this workspace
      </label>
      <select
        id={id}
        className="min-h-10 w-full rounded-lg border border-border bg-bg px-3 text-sm"
        value={profileId}
        onChange={(event) => setProfileId(event.target.value)}
      >
        {(catalog?.profiles ?? []).map(({ definition }) => (
          <option key={definition.id} value={definition.id}>
            {definition.name}
          </option>
        ))}
      </select>
      {setup ? <SetupCommand command={actionInvocationLabel(setup.definition.invocation)} /> : null}
      <Button
        disabled={mutation.isPending}
        onClick={() =>
          mutation.mutate({ type: 'select-preparation', profileId, expectedRevision: 0 })
        }
      >
        Use this profile
      </Button>
      <p className={HELP_CLASS}>
        New worktrees run setup before their first turn. Existing checkouts run it only when you
        choose Run setup.
      </p>
    </div>
  )
}
