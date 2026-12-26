import type { ChangeRequestLinkedSession } from '@shared/types/change-request-linked-sessions'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import { requestNoun } from '@/features/change-request-inspector/components'
import { NOT_A_PROJECT_EXPLANATION } from '../model/detail-words'

/* What Work on this and the linked Session's buttons say, in the row and in the ⋯ menu alike. */

export function isClosed(page: ChangeRequestPageDetail) {
  return page.detail.state === 'merged' || page.detail.state === 'closed'
}

export function workOnTitle(page: ChangeRequestPageDetail) {
  return page.projectPath === null
    ? NOT_A_PROJECT_EXPLANATION
    : `Start a Session in a worktree on ${page.detail.headRef}`
}

export function changesTitle(page: ChangeRequestPageDetail, session: ChangeRequestLinkedSession) {
  const noun = requestNoun(page.detail.repository.provider)
  return `Read this ${noun}'s code in “${session.title}”'s Changes panel`
}
