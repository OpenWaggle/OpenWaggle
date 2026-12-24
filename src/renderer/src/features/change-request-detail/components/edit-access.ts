import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import type { ChangeRequestWriteResult } from '@shared/types/change-request-write'

/*
 * Which of story 40's edits the header offers. The host must be able to do it; the person's
 * permissions decide where they are known. Unknown permissions (null) show the control, and the
 * Host refuses a write the person may not make.
 */

export function canEditRequest(page: ChangeRequestPageDetail) {
  return page.capabilities.edit && (page.permissions?.edit ?? true)
}

export function canSetLabels(page: ChangeRequestPageDetail) {
  return page.capabilities.labels && (page.permissions?.labels ?? true)
}

export function canSetReviewers(page: ChangeRequestPageDetail) {
  return page.capabilities.reviewers && (page.permissions?.requestReviewers ?? true)
}

/**
 * The sentence a write's answer leaves beside the control that asked, or null: a done write shows
 * its change once the request reads again, and a cancelled one is the person's own choice.
 */
export function writeFailure(result: ChangeRequestWriteResult) {
  if (result.status === 'done' || result.status === 'cancelled') return null
  return result.message
}
