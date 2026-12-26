import { useChangeRequestDetail } from '@/queries/change-request-page-sections'

/**
 * The writes and reads a tab may offer on one request: what the host can do (`capabilities`) and,
 * where the host says, what the person may do (`permissions`). Until the detail is read, or when
 * it cannot be, none: the tabs then show their read-only state.
 */
export interface ChangeRequestAbilities {
  readonly comment: boolean
  readonly editComment: boolean
  readonly threadReplies: boolean
  readonly resolveThreads: boolean
  readonly reactions: boolean
  readonly rerunChecks: boolean
  readonly checkLogs: boolean
  /** Images in comments and the description are read through the Host. */
  readonly images: boolean
}

const NO_ABILITIES: ChangeRequestAbilities = {
  comment: false,
  editComment: false,
  threadReplies: false,
  resolveThreads: false,
  reactions: false,
  rerunChecks: false,
  checkLogs: false,
  images: false,
}

export function useChangeRequestAbilities(url: string) {
  const { outcome } = useChangeRequestDetail(url)
  if (outcome?.ok !== true) return NO_ABILITIES
  const { capabilities, permissions } = outcome.value
  const abilities: ChangeRequestAbilities = {
    comment: capabilities.comment && permissions?.comment !== false,
    editComment: capabilities.editComment,
    threadReplies: capabilities.threadReplies,
    resolveThreads: capabilities.resolveThreads && permissions?.resolveThreads !== false,
    reactions: capabilities.reactions,
    rerunChecks: capabilities.rerunChecks,
    checkLogs: capabilities.checkLogs,
    images: capabilities.images,
  }
  return abilities
}
