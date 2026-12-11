import type { WorkspacePreparation } from '@shared/types/workspace-preparation'

/**
 * Where the Workspace setup of a launch that stopped at it stands now, from the setup's own state:
 * it waits to be checked, it runs, it ran, the person chose "Continue anyway" (skipped), the
 * person turned it on and sending again runs it (checked), or the person kept every setup command
 * off and sending again goes on without it (kept-off), as the Host's `runsSetupOnSend` decides.
 * Null for a setup that failed, or whose state is not known: the launch card then says what the
 * launch reported.
 */
export type LaunchSetupState = 'waiting' | 'running' | 'ran' | 'skipped' | 'checked' | 'kept-off'

export function launchSetupState(preparation: WorkspacePreparation | null | undefined) {
  if (!preparation) return null
  const reviews = new Set(
    preparation.snapshot.definitions
      .filter(({ definition }) => definition.phase === 'setup')
      .map(({ review }) => review),
  )
  // Checked: a setup command turned on runs on the next send; with every one kept off, none does.
  const keptOff = reviews.has('disabled') && !reviews.has('enabled')
  const settled = keptOff ? ('kept-off' as const) : ('checked' as const)
  const unsettled = reviews.has('required') ? ('waiting' as const) : settled
  const state: LaunchSetupState | null = {
    idle: unsettled,
    'review-required': unsettled,
    running: 'running' as const,
    succeeded: 'ran' as const,
    skipped: 'skipped' as const,
    failed: null,
  }[preparation.setup.status]
  return state
}

const RETRY = 'Retry to start the task.'

/**
 * The card for each state: its heading, its setup step, and its sentence. Nothing failed, so the
 * sentence is no error; `null` keeps the launch's own sentence, which says what to check.
 */
export const LAUNCH_SETUP_VIEW = {
  waiting: {
    heading: 'Worktree setup is waiting to be checked',
    step: { label: 'Project setup is waiting to be checked', state: 'waiting' },
    message: null,
  },
  running: {
    heading: 'Worktree setup is running',
    step: { label: 'Running project setup', state: 'active' },
    message: 'Workspace setup is running. Retry when it has finished.',
  },
  ran: {
    heading: 'Worktree setup finished',
    step: { label: 'Project setup finished', state: 'complete' },
    message: `Workspace setup finished. ${RETRY}`,
  },
  skipped: {
    heading: 'Worktree setup is accepted',
    step: { label: 'Project setup skipped', state: 'complete' },
    message: `Workspace setup was skipped. ${RETRY}`,
  },
  'kept-off': {
    heading: 'Worktree setup is accepted',
    step: { label: 'Project setup kept off', state: 'complete' },
    message: 'Workspace setup is kept off. Retry to start the task without it.',
  },
  checked: {
    heading: 'Worktree setup is accepted',
    step: { label: 'Project setup runs when you retry', state: 'pending' },
    message: 'Workspace setup is checked. Retry to run it and start the task.',
  },
} as const
