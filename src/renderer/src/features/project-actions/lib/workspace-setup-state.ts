import type { WorkspacePreparation } from '@shared/types/workspace-preparation'

/**
 * Where a Session's Workspace setup stands, from the setup's own state, as the launch card of a
 * first send that stopped at it and Session Summary both say it: it waits to be checked, it runs,
 * it ran, the person chose "Continue anyway" (skipped), the person turned it on and sending again
 * runs it (checked), or the person kept every setup command off and sending again goes on without
 * it (kept-off), or the setup has no command left, as after the person deleted the Setup action,
 * and sending again goes on without one (none). Null for a setup that failed, or whose state is
 * not known: the launch card then says what the launch reported.
 */
export type WorkspaceSetupState =
  | 'waiting'
  | 'running'
  | 'ran'
  | 'skipped'
  | 'checked'
  | 'kept-off'
  | 'none'

/**
 * Where a setup that has not run settles on the next send, as the Host decides: it waits while a
 * command needs checking (`runsSetupOnSend`), then runs only when its setup command is turned on,
 * and otherwise is marked skipped, kept off or absent (`ManagedWorkspacePreparation.run`).
 */
function unsettledState(preparation: WorkspacePreparation) {
  const setup = preparation.snapshot.definitions.filter(
    ({ definition }) => definition.phase === 'setup',
  )
  if (setup.some(({ review }) => review === 'required')) return 'waiting' as const
  const [first] = setup
  if (!first) return 'none' as const
  return first.review === 'enabled' ? ('checked' as const) : ('kept-off' as const)
}

export function workspaceSetupState(preparation: WorkspacePreparation | null | undefined) {
  if (!preparation) return null
  const unsettled = unsettledState(preparation)
  const state: WorkspaceSetupState | null = {
    idle: unsettled,
    'review-required': unsettled,
    running: 'running' as const,
    succeeded: 'ran' as const,
    skipped: 'skipped' as const,
    failed: null,
  }[preparation.setup.status]
  return state
}
