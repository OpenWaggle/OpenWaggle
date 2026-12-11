import type { WorkspacePreparation } from '@shared/types/workspace-preparation'

/**
 * Where the Workspace setup of a launch that stopped at it stands now, from the setup's own state:
 * it waits to be checked, it runs, it ran, the person chose "Continue anyway" (skipped), or the
 * person checked it and sending again runs it (or skips one kept off). Null for a setup that
 * failed, or whose state is not known: the launch card then says what the launch reported.
 */
export type LaunchSetupState = 'waiting' | 'running' | 'ran' | 'skipped' | 'checked'

export function launchSetupState(preparation: WorkspacePreparation | null | undefined) {
  if (!preparation) return null
  const awaitsReview = preparation.snapshot.definitions.some(
    ({ definition, review }) => definition.phase === 'setup' && review === 'required',
  )
  const state: LaunchSetupState | null = {
    idle: awaitsReview ? ('waiting' as const) : ('checked' as const),
    'review-required': awaitsReview ? ('waiting' as const) : ('checked' as const),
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
  checked: {
    heading: 'Worktree setup is accepted',
    step: { label: 'Project setup runs when you retry', state: 'pending' },
    message: 'Workspace setup is checked. Retry to run it and start the task.',
  },
} as const
