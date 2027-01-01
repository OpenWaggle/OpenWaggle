import {
  type ChangeRequestCapabilities,
  NO_CHANGE_REQUEST_CAPABILITIES,
} from '@shared/types/change-request-driver'

/*
 * What the TanStack Source driver declares, in a module of its own: the change-request service
 * registers the driver by these before its lazy module loads (ADR 0109). Why each capability is
 * off is written in tanstack-source-change-request-driver.ts.
 */

export const TANSTACK_SOURCE_PROVIDER_ID = 'tanstack-source'

export const TANSTACK_SOURCE_CHANGE_REQUEST_CAPABILITIES: ChangeRequestCapabilities = {
  ...NO_CHANGE_REQUEST_CAPABILITIES,
  listStates: ['open', 'closed', 'merged', 'all'],
  hostWideList: true,
  hostListFilters: ['repositories', 'draft', 'labels', 'author'],
  activity: true,
  checks: true,
  checkLogs: true,
  rerunChecks: true,
  diff: true,
  commits: true,
  fileContents: true,
  actions: ['merge', 'ready', 'draft', 'close', 'reopen', 'update-branch', 'disable-auto-merge'],
  mergeMethods: ['merge', 'squash', 'rebase'],
  updateBranchMethods: ['merge', 'rebase'],
  edit: true,
  editBase: true,
  comment: true,
  editComment: true,
  threadReplies: true,
  resolveThreads: true,
  reviewVerdicts: ['comment', 'approve', 'request-changes'],
  lineComments: true,
  reviewers: true,
  labels: true,
  create: true,
  draftRequests: true,
  defaultBranch: true,
  branchLookup: true,
  liveEvents: true,
  hostRepositoryList: true,
  createRepository: true,
}
