import { electronInvokeErrorName } from './session-host-unreachable'

/**
 * The name of the error a Pop out is refused with when the drafts the main window gives up, joined
 * with ones an earlier pop-out of the Session gave back that it has not filed, would pass a
 * handover's bounds (`ReturnedDraftsPastBoundsError` in the main process).
 */
export const RETURNED_DRAFTS_PAST_BOUNDS_ERROR_NAME = 'ReturnedDraftsPastBoundsError'

/** Whether a Pop out failed with that refusal: the renderer sees the error's name as text. */
export function isReturnedDraftsPastBoundsRefusal(error: unknown) {
  return (
    error instanceof Error &&
    electronInvokeErrorName(error.message) === RETURNED_DRAFTS_PAST_BOUNDS_ERROR_NAME
  )
}
