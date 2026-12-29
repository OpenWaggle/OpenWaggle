import type { ChangeRequestAction } from '@shared/types/change-request-hosted'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import type {
  ChangeRequestWrite,
  ChangeRequestWriteResult,
} from '@shared/types/change-request-write'

/* Which of the request's lifecycle actions the header offers, and what a write's answer says. */

/** The host can do it and, where the person's permissions are known, the person may. */
export function allowsAction(page: ChangeRequestPageDetail, action: ChangeRequestAction) {
  if (!page.capabilities.actions.includes(action)) return false
  return page.permissions === null || page.permissions.actions.includes(action)
}

/** A short commit as the header names it. */
export const SHORT_COMMIT = 7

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

/** Not on a merged or closed request: the host takes review requests only while it is open. */
export function canSetReviewers(page: ChangeRequestPageDetail) {
  const open = page.detail.state === 'open' || page.detail.state === 'draft'
  return open && page.capabilities.reviewers && (page.permissions?.requestReviewers ?? true)
}

/**
 * The sentence a write's answer leaves beside the control that asked, or null: a done write shows
 * its change once the request reads again, and a cancelled one is the person's own choice.
 */
export function writeFailure(result: ChangeRequestWriteResult) {
  if (result.status === 'done' || result.status === 'cancelled') return null
  return result.message
}

/**
 * A write refused because new commits arrived has said what it had to once the Code tab shows a
 * head past the one the write was pinned to. While the tab shows that head, or no tab shows, it stays.
 */
export function newCommitsSeen(
  answer: { readonly result: ChangeRequestWriteResult; readonly pin: string | null },
  shownPin: string | null,
) {
  if (answer.result.status !== 'head-moved') return false
  return answer.pin !== null && shownPin !== null && shownPin !== answer.pin
}

/**
 * What a write's answer says. A merge or an auto-merge the Host did not run because new commits
 * arrived names what the person can look at (`lookAt`: the page's Commits and Code tabs by
 * default; the inspector, which has neither, names the host), and the head the Host saw where it
 * says one.
 */
export function answerSentence(
  {
    action,
    result,
  }: {
    readonly action: ChangeRequestWrite['action']
    readonly result: ChangeRequestWriteResult
  },
  lookAt = 'in Commits or Code',
) {
  if (result.status !== 'head-moved') return writeFailure(result)
  const head =
    result.headCommit === null ? '' : ` (now at ${result.headCommit.slice(0, SHORT_COMMIT)})`
  if (action === 'merge') {
    return `New commits arrived${head}, so this was not merged. Look at them ${lookAt}, then merge again.`
  }
  if (action === 'enable-auto-merge') {
    return `New commits arrived${head}, so auto-merge was not turned on. Look at them ${lookAt}, then try again.`
  }
  return writeFailure(result)
}
