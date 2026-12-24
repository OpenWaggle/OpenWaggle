import type {
  ChangeRequestMergeMethod,
  VcsChangeRequestDetails,
} from '@shared/types/change-request'

/*
 * Whether a person's merge may go ahead on the request as just read: the Session's merge (#736)
 * and the Pull requests page's merge ask the same question with the same words. The main bundle
 * holds this module and hands it to the pull request tools' module (pull-request-tools-module-file.ts).
 */

/** What the person reads when the head moved after they reviewed it, before or during a merge. */
export const HEAD_MOVED_MESSAGE =
  'The request head changed. Refresh and review the latest commit before merging.'

export type MergeRefusal =
  | { readonly code: 'head-moved'; readonly message: string }
  | { readonly code: 'rejected'; readonly message: string }

function refusal(code: MergeRefusal['code'], message: string) {
  const value: MergeRefusal = { code, message }
  return value
}

/** Why a merge of `method` pinned to `expectedHeadCommit` cannot go ahead, or null. */
export function mergeRefusal(
  request: Pick<VcsChangeRequestDetails, 'headCommit' | 'merge'>,
  method: ChangeRequestMergeMethod,
  expectedHeadCommit: string,
) {
  if (request.headCommit !== expectedHeadCommit) return refusal('head-moved', HEAD_MOVED_MESSAGE)
  if (!request.merge.allowed) {
    return refusal('rejected', request.merge.reason ?? 'The provider currently blocks this merge.')
  }
  if (!request.merge.methods.includes(method)) {
    return refusal('rejected', `The provider does not support the selected ${method} merge method.`)
  }
  return null
}
