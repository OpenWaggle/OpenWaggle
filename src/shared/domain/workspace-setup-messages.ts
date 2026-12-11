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
 * The sentence for a setup that blocks the run, in the words Workspace setup uses: a setup that
 * needs review reads "Check it before it runs", as its card says, and is opened with "Check the
 * setup".
 */
export function workspaceSetupBlockedMessage(status: PreparationExecution['status']) {
  if (status === 'review-required') {
    return `${WORKSPACE_SETUP_PROBLEM} needs you to check it before it runs. ${WORKSPACE_SETUP_WHERE} and choose Check the setup, or Continue anyway.`
  }
  if (status === 'failed') {
    return `${WORKSPACE_SETUP_PROBLEM} failed. ${WORKSPACE_SETUP_WHERE} to retry it, or Continue anyway.`
  }
  return `${WORKSPACE_SETUP_PROBLEM} is ${status.replaceAll('-', ' ')}. ${WORKSPACE_SETUP_WHERE} to run it, or Continue anyway.`
}
