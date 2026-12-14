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
