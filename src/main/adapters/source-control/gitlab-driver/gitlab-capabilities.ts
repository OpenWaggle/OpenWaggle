import {
  type ChangeRequestCapabilities,
  NO_CHANGE_REQUEST_CAPABILITIES,
} from '@shared/types/change-request-driver'

/*
 * What the GitLab driver declares, in a module of its own: the change-request service registers
 * the driver by these before its lazy module loads (ADR 0109). Why each capability is off is
 * written in gitlab-change-request-driver.ts.
 */

export const GITLAB_CHANGE_REQUEST_CAPABILITIES: ChangeRequestCapabilities = {
  ...NO_CHANGE_REQUEST_CAPABILITIES,
  listStates: ['open', 'closed', 'merged', 'all'],
  hostWideList: true,
  hostListFilters: ['draft', 'labels'],
  activity: true,
  checks: true,
  listChecks: true,
  checkLogs: true,
  rerunChecks: true,
  diff: true,
  diffAtCommit: true,
  commits: true,
  fileContents: true,
  viewerPermissions: true,
  actions: [
    'merge',
    'ready',
    'draft',
    'close',
    'reopen',
    'delete-branch',
    'update-branch',
    'enable-auto-merge',
    'disable-auto-merge',
  ],
  mergeMethods: ['merge', 'squash'],
  updateBranchMethods: ['rebase'],
  edit: true,
  editBase: true,
  comment: true,
  editComment: true,
  threadReplies: true,
  resolveThreads: true,
  reactions: true,
  reviewVerdicts: ['comment', 'approve'],
  lineComments: true,
  reviewers: true,
  labels: true,
  create: true,
  draftRequests: true,
  defaultBranch: true,
  branchLookup: true,
  forkLookups: true,
  hostRepositoryList: true,
  createRepository: true,
}
