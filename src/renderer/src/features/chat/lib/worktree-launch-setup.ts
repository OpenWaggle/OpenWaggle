import type { WorkspacePreparation } from '@shared/types/workspace-preparation'

/**
 * Where the Workspace setup of a launch that stopped at it stands now, from the setup's own state:
 * it waits to be checked, it runs, it ran, the person chose "Continue anyway" (skipped), the
 * person turned it on and sending again runs it (checked), or the person kept every setup command
 * off and sending again goes on without it (kept-off), or the setup has no command left, as after
 * the person deleted the Setup action, and sending again goes on without one (none). Null for a
 * setup that failed, or whose state is not known: the launch card then says what the launch
 * reported.
 */
export type LaunchSetupState =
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

export function launchSetupState(preparation: WorkspacePreparation | null | undefined) {
  if (!preparation) return null
  const unsettled = unsettledState(preparation)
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
  none: {
    heading: 'Worktree setup is accepted',
    step: { label: 'No project setup to run', state: 'complete' },
    message: 'This Workspace has no setup to run. Retry to start the task.',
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
