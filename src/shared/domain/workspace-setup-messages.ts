import type { PreparationExecution } from '../types/workspace-preparation'

/**
 * What a run says when its worktree's Workspace setup has not succeeded, so it cannot start. The
 * error classifier recognises {@link WORKSPACE_SETUP_WHERE} and shows the message from
 * {@link WORKSPACE_SETUP_PROBLEM} on, in place of a generic error.
 */
export const WORKSPACE_SETUP_PROBLEM = 'Workspace setup'

/** Where the person settles it, the same in every status's message. */
export const WORKSPACE_SETUP_WHERE = 'Open Workspace setup in Project Actions or Session Summary'

/**
 * The labels of Workspace setup's buttons (PreparationSnapshotDetails), for the sentence a blocked
 * run shows. The buttons keep their own literals: read from here, the section's chunk crossed the
 * initial renderer budget. WorkspaceSetupSection.blocked-run-message holds the two together.
 */
const WORKSPACE_SETUP_BUTTONS = {
  check: 'Check the setup',
  continueAnyway: 'Continue anyway',
  retry: 'Retry setup',
  run: 'Run setup',
} as const

function choose(...labels: readonly string[]) {
  return `${WORKSPACE_SETUP_WHERE} and choose ${labels.map((label) => `"${label}"`).join(' or ')}.`
}

/**
 * The sentence for a setup that blocks the run, naming only buttons Workspace setup shows in that
 * status: "Continue anyway" only for a setup that failed or needs review.
 */
export function workspaceSetupBlockedMessage(status: PreparationExecution['status']) {
  const { check, continueAnyway, retry, run } = WORKSPACE_SETUP_BUTTONS
  if (status === 'review-required') {
    return `${WORKSPACE_SETUP_PROBLEM} needs you to check it before it runs. ${choose(check, continueAnyway)}`
  }
  if (status === 'failed') {
    return `${WORKSPACE_SETUP_PROBLEM} failed. ${choose(retry, continueAnyway)}`
  }
  if (status === 'running') {
    return `${WORKSPACE_SETUP_PROBLEM} is still running. ${WORKSPACE_SETUP_WHERE} to follow it, and send again when it has finished.`
  }
  return `${WORKSPACE_SETUP_PROBLEM} has not run. ${choose(run)}`
}

/**
 * Whether a run's error is one of the sentences above: its worktree's Workspace setup blocked it.
 * Every one names where the person settles it, which the error classifier matches too.
 */
export function isWorkspaceSetupBlockedMessage(message: string) {
  return message.includes(WORKSPACE_SETUP_WHERE)
}
