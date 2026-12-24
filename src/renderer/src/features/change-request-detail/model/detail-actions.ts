import type { ChangeRequestAction } from '@shared/types/change-request-hosted'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import type { ChangeRequestWriteResult } from '@shared/types/change-request-write'

/* Which of the request's lifecycle actions the header offers, and what a write's answer says. */

/** The host can do it and, where the person's permissions are known, the person may. */
export function allowsAction(page: ChangeRequestPageDetail, action: ChangeRequestAction) {
  if (!page.capabilities.actions.includes(action)) return false
  return page.permissions === null || page.permissions.actions.includes(action)
}

/** A short commit as the header names it. */
export const SHORT_COMMIT = 7

/**
 * What a write's answer leaves beside the control that asked: nothing for done or cancelled
 * (the request reads again and shows the change, or the person said no), else its sentence.
 */
export function writeNotice(result: ChangeRequestWriteResult) {
  if (result.status === 'done' || result.status === 'cancelled') return null
  return result.message
}
