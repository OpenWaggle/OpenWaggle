import type { WorkspacePreparation } from '@shared/types/workspace-preparation'

/** The catalog grant must not outlive a failed Workspace snapshot save. */
export async function commitReviewedSnapshot<T>(
  save: () => Promise<T>,
  undoReview: void | (() => Promise<void>),
) {
  try {
    return await save()
  } catch (error) {
    if (undoReview) {
      try {
        await undoReview()
      } catch (undoError) {
        throw new AggregateError(
          [error, undoError],
          'Workspace review failed and the shared approval could not be restored. Reload and review the shared setup before using another worktree.',
          { cause: undoError },
        )
      }
    }
    throw error
  }
}

/**
 * Whether sending a message runs the Workspace's setup first (`run` reads its review): it has not
 * run, it is running, or it stopped for review and the person has since checked it ("Turn on this
 * version" or "Keep it off"), so no setup definition still waits for review. A setup kept off is
 * then skipped. One that failed or was skipped waits for the person's own choice.
 */
export function runsSetupOnSend(state: WorkspacePreparation) {
  const { status } = state.setup
  if (status === 'idle' || status === 'running') return true
  return (
    status === 'review-required' &&
    !state.snapshot.definitions.some(
      ({ definition, review }) => definition.phase === 'setup' && review === 'required',
    )
  )
}
