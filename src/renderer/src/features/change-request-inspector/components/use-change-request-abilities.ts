import type { ChangeRequestCapabilities } from '@shared/types/change-request-driver'
import { useChangeRequestDetail } from '@/queries/change-request-page-sections'
import { INSPECTOR_TABS } from '../model/inspector-tab'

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
  /** Approve and run: the head's workflow runs that wait for a maintainer. */
  readonly approveWorkflowRuns: boolean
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
  approveWorkflowRuns: false,
  checkLogs: false,
  images: false,
}

/**
 * Whether the Host can approve waiting workflow runs. A Host from before Approve and run sends no
 * `approveWorkflowRuns` key, so what a window reads may lack it, whatever the shared type says.
 */
function approvesWorkflowRuns(
  capabilities: Partial<Pick<ChangeRequestCapabilities, 'approveWorkflowRuns'>>,
) {
  return capabilities.approveWorkflowRuns === true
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
    approveWorkflowRuns: approvesWorkflowRuns(capabilities),
    checkLogs: capabilities.checkLogs,
    images: capabilities.images,
  }
  return abilities
}

/**
 * The reads the host takes for one request: its checks and its conversation. Until the detail
 * says, or when it cannot be read, both: a tab then shows the host's own answer, as before the
 * capability flags reached the window.
 */
export function useChangeRequestReads(url: string) {
  const { outcome } = useChangeRequestDetail(url)
  const capabilities = outcome?.ok === true ? outcome.value.capabilities : null
  const reads = { checks: capabilities?.checks ?? true, activity: capabilities?.activity ?? true }
  // ADR 0109: a tab the host cannot fill is not drawn.
  const tabs = INSPECTOR_TABS.filter(
    (tab) => tab === 'overview' || (tab === 'checks' ? reads.checks : reads.activity),
  )
  return { ...reads, tabs }
}
